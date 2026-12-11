import { createClient } from '@supabase/supabase-js';
import { idbGetAllConversations, idbSaveConversation } from './indexedDbVault.js';
import { getLocalGraph, upsertLocalGraphBatch } from './realtimeCognitiveEngine.js';

/**
 * LAF 24/7 Supabase Cloud Realtime Sync Engine
 * Encrypts conversations, Legacy Knowledge Graph, Context Memories, and Proactive Insights
 * client-side using WebCrypto AES-256-GCM before syncing to `public.laf_user_vault`,
 * then streams live cross-device updates over Supabase Realtime.
 */

const SUPABASE_URL = import.meta.env?.VITE_SUPABASE_URL || '';
const SUPABASE_ANON_KEY = import.meta.env?.VITE_SUPABASE_ANON_KEY || '';
const VAULT_TABLE = 'laf_user_vault';
const CLIENT_INSTANCE_ID = `cli_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

let supabaseClient = null;
let pushTimers = new Map();
let tableMissingFlag = false;

export function isSupabaseConfigured() {
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
}

export function getSupabaseClient() {
  if (!isSupabaseConfigured()) return null;
  if (!supabaseClient) {
    supabaseClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      realtime: { params: { eventsPerSecond: 5 } }
    });
  }
  return supabaseClient;
}

function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export async function deriveUserHash(username = '') {
  const norm = `laf_v1_user:${String(username || '').trim().toLowerCase()}`;
  const data = new TextEncoder().encode(norm);
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .slice(0, 32);
  }
  let h = 2166136261;
  for (let i = 0; i < norm.length; i++) {
    h ^= norm.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `laf_${(h >>> 0).toString(16).padStart(8, '0')}_fallback_hash`;
}

async function deriveAesKey(username = '') {
  const subtle = typeof crypto !== 'undefined' ? crypto.subtle : null;
  if (!subtle) return null;
  const norm = String(username || '').trim().toLowerCase();
  const keyMaterial = await subtle.importKey(
    'raw',
    new TextEncoder().encode(`LAF_E2EE_2026:${norm}`),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: new TextEncoder().encode(`laf_salt_${norm}`),
      iterations: 10000,
      hash: 'SHA-256'
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptPayload(payloadObj, username) {
  const json = JSON.stringify(payloadObj);
  const key = await deriveAesKey(username);
  if (!key) {
    return `plain:${btoa(unescape(encodeURIComponent(json)))}`;
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(json)
  );
  return `${bytesToBase64(iv)}:${bytesToBase64(new Uint8Array(cipherBuf))}`;
}

async function decryptPayload(cipherStr, username) {
  if (!cipherStr || typeof cipherStr !== 'string') return null;
  if (cipherStr.startsWith('plain:')) {
    try {
      return JSON.parse(decodeURIComponent(escape(atob(cipherStr.slice(6)))));
    } catch {
      return null;
    }
  }
  const parts = cipherStr.split(':');
  if (parts.length !== 2) return null;
  const key = await deriveAesKey(username);
  if (!key) return null;
  try {
    const iv = base64ToBytes(parts[0]);
    const cipherBytes = base64ToBytes(parts[1]);
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      cipherBytes
    );
    return JSON.parse(new TextDecoder().decode(plainBuf));
  } catch {
    return null;
  }
}

function safeJsonParse(raw, fallback) {
  try {
    const v = JSON.parse(raw);
    return v ?? fallback;
  } catch {
    return fallback;
  }
}

export async function collectLocalVaultSnapshot(username) {
  const u = String(username || '').trim().toLowerCase();
  const idbConvs = await idbGetAllConversations(u);
  const compactConvs = (idbConvs || []).slice(0, 40).map((c) => ({
    id: c.id,
    title: c.title,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
    messages: (c.messages || []).slice(-60).map((m) => ({
      role: m.role,
      content: m.content,
      provider: m.provider,
      auditReport: m.auditReport || null,
      nuanceState: m.nuanceState || null,
      nuanceLabel: m.nuanceLabel || null,
      timestamp: m.timestamp,
      attachment: m.attachment
        ? {
            name: m.attachment.name,
            size: m.attachment.size,
            formattedSize: m.attachment.formattedSize,
            mimeType: m.attachment.mimeType,
            isImage: m.attachment.isImage,
            isPdf: m.attachment.isPdf
          }
        : null
    }))
  }));

  const graph = getLocalGraph(u);
  const memories = safeJsonParse(localStorage.getItem(`laf_context_memories_${u}`) || '[]', []);
  const directives = safeJsonParse(localStorage.getItem(`laf_directives_${u}`) || '[]', []);
  const insights = safeJsonParse(localStorage.getItem(`laf_proactive_v1_${u}`) || '[]', []);
  const cloudAgencyConfig = safeJsonParse(localStorage.getItem(`laf_cloud_agency_cfg_${u}`) || 'null', null);
  const cloudAgencyActions = safeJsonParse(localStorage.getItem(`laf_cloud_agency_actions_${u}`) || '[]', []);

  // Also include localStorage conversations if IndexedDB was not populated yet
  const lsDb = safeJsonParse(localStorage.getItem(`laf_user_db_${u}`) || 'null', null);
  const convMap = new Map();
  if (lsDb && Array.isArray(lsDb.conversations)) {
    lsDb.conversations.forEach((c) => { if (c?.id) convMap.set(c.id, c); });
  }
  compactConvs.forEach((c) => { if (c?.id) convMap.set(c.id, c); });
  const mergedCompactConvs = Array.from(convMap.values()).slice(0, 40);

  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    conversations: mergedCompactConvs,
    knowledgeGraph: graph,
    contextMemories: Array.isArray(memories) ? memories : [],
    directives: Array.isArray(directives) ? directives : [],
    proactiveInsights: Array.isArray(insights) ? insights : [],
    cloudAgencyConfig,
    cloudAgencyActions: Array.isArray(cloudAgencyActions) ? cloudAgencyActions.slice(0, 30) : []
  };
}

async function applyCloudSnapshot(username, cloudData) {
  if (!cloudData || typeof cloudData !== 'object') return false;
  const u = String(username || '').trim().toLowerCase();

  // 1. Merge conversations by ID & updatedAt into IndexedDB and localStorage summary
  if (Array.isArray(cloudData.conversations)) {
    const localConvs = await idbGetAllConversations(u);
    const localMap = new Map((localConvs || []).map((c) => [c.id, c]));
    for (const remoteConv of cloudData.conversations) {
      if (!remoteConv?.id) continue;
      const local = localMap.get(remoteConv.id);
      const remoteTime = new Date(remoteConv.updatedAt || remoteConv.createdAt || 0).getTime();
      const localTime = local ? new Date(local.updatedAt || local.createdAt || 0).getTime() : 0;
      if (!local || remoteTime > localTime || (remoteConv.messages?.length || 0) > (local.messages?.length || 0)) {
        await idbSaveConversation(u, remoteConv);
        localMap.set(remoteConv.id, remoteConv);
      }
    }
    try {
      const existingDb = safeJsonParse(localStorage.getItem(`laf_user_db_${u}`) || 'null', {
        username,
        createdAt: new Date().toISOString(),
        conversations: [],
        userPreferences: { theme: 'dark', conciseness: 'short' }
      });
      const mergedList = Array.from(localMap.values()).sort(
        (a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0)
      );
      existingDb.conversations = mergedList.slice(0, 30);
      localStorage.setItem(`laf_user_db_${u}`, JSON.stringify(existingDb));
    } catch {}
  }

  // 2. Merge Knowledge Graph (avoid triggering re-push echo)
  if (cloudData.knowledgeGraph?.nodes?.length) {
    upsertLocalGraphBatch(u, {
      nodes: cloudData.knowledgeGraph.nodes,
      edges: cloudData.knowledgeGraph.edges || []
    }, { skipCloudSync: true });
  }

  // 3. Merge Context Memories
  if (Array.isArray(cloudData.contextMemories) && cloudData.contextMemories.length > 0) {
    const localMem = safeJsonParse(localStorage.getItem(`laf_context_memories_${u}`) || '[]', []);
    const byKey = new Map();
    [...localMem, ...cloudData.contextMemories].forEach((m) => {
      if (!m?.key) return;
      const k = `${m.category || 'fact'}:${m.key.toLowerCase()}`;
      byKey.set(k, m);
    });
    localStorage.setItem(`laf_context_memories_${u}`, JSON.stringify(Array.from(byKey.values())));
  }

  // 4. Merge Proactive Insights
  if (Array.isArray(cloudData.proactiveInsights) && cloudData.proactiveInsights.length > 0) {
    const localIns = safeJsonParse(localStorage.getItem(`laf_proactive_v1_${u}`) || '[]', []);
    const byId = new Map();
    [...cloudData.proactiveInsights, ...localIns].forEach((i) => {
      if (!i?.id) return;
      const existing = byId.get(i.id);
      byId.set(i.id, existing?.dismissed ? existing : i);
    });
    localStorage.setItem(`laf_proactive_v1_${u}`, JSON.stringify(Array.from(byId.values()).slice(0, 20)));
  }

  // 5. Merge Directives
  if (Array.isArray(cloudData.directives) && cloudData.directives.length > 0) {
    const localDir = safeJsonParse(localStorage.getItem(`laf_directives_${u}`) || '[]', []);
    const merged = Array.from(new Set([...localDir, ...cloudData.directives]));
    localStorage.setItem(`laf_directives_${u}`, JSON.stringify(merged));
  }

  // 6. Merge 24/7 Cloud Agency Config & Audit Queue
  if (cloudData.cloudAgencyConfig && typeof cloudData.cloudAgencyConfig === 'object') {
    const localCfg = safeJsonParse(localStorage.getItem(`laf_cloud_agency_cfg_${u}`) || '{}', {});
    if (!localCfg.githubToken && cloudData.cloudAgencyConfig.githubToken) {
      localStorage.setItem(`laf_cloud_agency_cfg_${u}`, JSON.stringify(cloudData.cloudAgencyConfig));
    }
  }
  if (Array.isArray(cloudData.cloudAgencyActions) && cloudData.cloudAgencyActions.length > 0) {
    const localActs = safeJsonParse(localStorage.getItem(`laf_cloud_agency_actions_${u}`) || '[]', []);
    const byId = new Map();
    [...cloudData.cloudAgencyActions, ...localActs].forEach((a) => {
      if (!a?.id) return;
      const cur = byId.get(a.id);
      byId.set(a.id, cur && cur.status !== 'pending' ? cur : a);
    });
    const mergedActs = Array.from(byId.values())
      .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
      .slice(0, 30);
    localStorage.setItem(`laf_cloud_agency_actions_${u}`, JSON.stringify(mergedActs));
  }

  return true;
}

export async function pullUserVaultFromSupabase(username) {
  const client = getSupabaseClient();
  if (!client || !username || tableMissingFlag) {
    return { synced: false, reason: tableMissingFlag ? 'schema_pending' : 'unconfigured' };
  }

  try {
    const userHash = await deriveUserHash(username);
    const { data, error } = await client
      .from(VAULT_TABLE)
      .select('encrypted_payload, updated_at, client_id')
      .eq('user_hash', userHash)
      .maybeSingle();

    if (error) {
      if (error.code === 'PGRST205' || String(error.message || '').includes('laf_user_vault')) {
        tableMissingFlag = true;
        return { synced: false, reason: 'schema_pending' };
      }
      return { synced: false, reason: error.message };
    }

    if (!data?.encrypted_payload) {
      return { synced: true, empty: true };
    }

    const decrypted = await decryptPayload(data.encrypted_payload, username);
    if (decrypted) {
      await applyCloudSnapshot(username, decrypted);
    }
    return { synced: true, updatedAt: data.updated_at };
  } catch (err) {
    return { synced: false, reason: err.message };
  }
}

export function schedulePushUserVaultToSupabase(username, delayMs = 600) {
  if (!isSupabaseConfigured() || !username || tableMissingFlag) return;
  const key = String(username).trim().toLowerCase();
  if (pushTimers.has(key)) clearTimeout(pushTimers.get(key));
  const tid = setTimeout(() => {
    pushTimers.delete(key);
    pushUserVaultToSupabase(username).catch(() => {});
  }, delayMs);
  pushTimers.set(key, tid);
}

export async function pushUserVaultToSupabase(username) {
  const client = getSupabaseClient();
  if (!client || !username || tableMissingFlag) {
    return { synced: false, reason: tableMissingFlag ? 'schema_pending' : 'unconfigured' };
  }

  try {
    const userHash = await deriveUserHash(username);
    const snapshot = await collectLocalVaultSnapshot(username);
    const encryptedPayload = await encryptPayload(snapshot, username);

    const { error } = await client
      .from(VAULT_TABLE)
      .upsert(
        {
          user_hash: userHash,
          client_id: CLIENT_INSTANCE_ID,
          encrypted_payload: encryptedPayload,
          updated_at: new Date().toISOString()
        },
        { onConflict: 'user_hash' }
      );

    if (error) {
      if (error.code === 'PGRST205' || String(error.message || '').includes('laf_user_vault')) {
        tableMissingFlag = true;
        return { synced: false, reason: 'schema_pending' };
      }
      return { synced: false, reason: error.message };
    }

    return { synced: true, updatedAt: snapshot.updatedAt };
  } catch (err) {
    return { synced: false, reason: err.message };
  }
}

export function subscribeUserVaultRealtime(username, onRemoteUpdate) {
  const client = getSupabaseClient();
  if (!client || !username || tableMissingFlag) return () => {};

  let channel = null;
  let active = true;

  deriveUserHash(username).then((userHash) => {
    if (!active) return;
    channel = client
      .channel(`laf_vault_${userHash}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: VAULT_TABLE,
          filter: `user_hash=eq.${userHash}`
        },
        async (payload) => {
          const row = payload?.new;
          if (!row?.encrypted_payload || row.client_id === CLIENT_INSTANCE_ID) return;
          const decrypted = await decryptPayload(row.encrypted_payload, username);
          if (decrypted) {
            await applyCloudSnapshot(username, decrypted);
            if (typeof onRemoteUpdate === 'function') {
              onRemoteUpdate(decrypted);
            }
          }
        }
      )
      .subscribe();
  });

  return () => {
    active = false;
    if (channel) {
      try { client.removeChannel(channel); } catch {}
    }
  };
}
