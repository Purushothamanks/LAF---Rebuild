import { createClient } from '@supabase/supabase-js';
import {
  idbGetAllConversations,
  idbSaveConversation,
  idbDeleteConversation,
  idbClearUserConversations
} from './indexedDbVault.js';
import { getLocalGraph, upsertLocalGraphBatch } from './realtimeCognitiveEngine.js';

/**
 * LAF 24/7 Supabase Cloud Realtime Sync Engine
 * Encrypts conversations, deletion tombstones, Legacy Knowledge Graph, Context Memories,
 * and Proactive Insights client-side using WebCrypto AES-256-GCM before syncing to
 * `public.laf_user_vault`, then streams live cross-device updates over Supabase Realtime.
 */

const SUPABASE_URL = import.meta.env?.VITE_SUPABASE_URL || '';
const SUPABASE_ANON_KEY = import.meta.env?.VITE_SUPABASE_ANON_KEY || '';
const VAULT_TABLE = 'laf_user_vault';
const CLIENT_INSTANCE_ID = `cli_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
const MAX_TOMBSTONES = 200;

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

// =========================================================================
// DELETION TOMBSTONES (prevents deleted chats/memories from resurrecting)
// =========================================================================
function syncMetaKey(username = '') {
  return `laf_sync_meta_${String(username || '').trim().toLowerCase()}`;
}

function emptySyncMeta() {
  return {
    deletedConvIds: {},
    clearedConvsAt: 0,
    deletedMemoryKeys: {},
    clearedMemoriesAt: 0
  };
}

function pruneMap(mapObj = {}, maxEntries = MAX_TOMBSTONES) {
  const entries = Object.entries(mapObj || {}).filter(([, ts]) => Number(ts) > 0);
  if (entries.length <= maxEntries) return Object.fromEntries(entries);
  entries.sort((a, b) => Number(b[1]) - Number(a[1]));
  return Object.fromEntries(entries.slice(0, maxEntries));
}

export function getSyncMeta(username = '') {
  if (typeof window === 'undefined' || !username) return emptySyncMeta();
  const parsed = safeJsonParse(localStorage.getItem(syncMetaKey(username)) || 'null', null);
  return {
    deletedConvIds: parsed?.deletedConvIds && typeof parsed.deletedConvIds === 'object' ? parsed.deletedConvIds : {},
    clearedConvsAt: Number(parsed?.clearedConvsAt || 0),
    deletedMemoryKeys: parsed?.deletedMemoryKeys && typeof parsed.deletedMemoryKeys === 'object' ? parsed.deletedMemoryKeys : {},
    clearedMemoriesAt: Number(parsed?.clearedMemoriesAt || 0)
  };
}

function saveSyncMeta(username = '', meta) {
  if (typeof window === 'undefined' || !username) return;
  try {
    localStorage.setItem(syncMetaKey(username), JSON.stringify({
      deletedConvIds: pruneMap(meta.deletedConvIds),
      clearedConvsAt: Number(meta.clearedConvsAt || 0),
      deletedMemoryKeys: pruneMap(meta.deletedMemoryKeys),
      clearedMemoriesAt: Number(meta.clearedMemoriesAt || 0)
    }));
  } catch {}
}

function mergeSyncMeta(localMeta, remoteMeta) {
  const merged = emptySyncMeta();
  merged.clearedConvsAt = Math.max(Number(localMeta?.clearedConvsAt || 0), Number(remoteMeta?.clearedConvsAt || 0));
  merged.clearedMemoriesAt = Math.max(Number(localMeta?.clearedMemoriesAt || 0), Number(remoteMeta?.clearedMemoriesAt || 0));

  for (const src of [localMeta?.deletedConvIds || {}, remoteMeta?.deletedConvIds || {}]) {
    for (const [id, ts] of Object.entries(src)) {
      const n = Number(ts || 0);
      if (n > 0) merged.deletedConvIds[id] = Math.max(Number(merged.deletedConvIds[id] || 0), n);
    }
  }
  for (const src of [localMeta?.deletedMemoryKeys || {}, remoteMeta?.deletedMemoryKeys || {}]) {
    for (const [k, ts] of Object.entries(src)) {
      const n = Number(ts || 0);
      if (n > 0) merged.deletedMemoryKeys[k] = Math.max(Number(merged.deletedMemoryKeys[k] || 0), n);
    }
  }

  merged.deletedConvIds = pruneMap(merged.deletedConvIds);
  merged.deletedMemoryKeys = pruneMap(merged.deletedMemoryKeys);
  return merged;
}

export function isConversationDeleted(meta, conv) {
  if (!conv?.id) return true;
  const convTime = new Date(conv.updatedAt || conv.createdAt || 0).getTime();
  const clearedAt = Number(meta?.clearedConvsAt || 0);
  if (clearedAt > 0 && convTime <= clearedAt) return true;
  const deletedAt = Number(meta?.deletedConvIds?.[conv.id] || 0);
  if (deletedAt > 0 && convTime <= deletedAt) return true;
  return false;
}

export function memoryCanonicalKey(mem = {}) {
  return `${String(mem.category || 'fact').toLowerCase()}:${String(mem.key || '').trim().toLowerCase()}`;
}

export function isMemoryDeleted(meta, mem) {
  if (!mem?.key) return true;
  const memTime = new Date(mem.updatedAt || mem.createdAt || 0).getTime();
  const clearedAt = Number(meta?.clearedMemoriesAt || 0);
  if (clearedAt > 0 && memTime <= clearedAt) return true;
  const k = memoryCanonicalKey(mem);
  const deletedAt = Number(meta?.deletedMemoryKeys?.[k] || 0);
  if (deletedAt > 0 && memTime <= deletedAt) return true;
  return false;
}

export function recordDeletedConversation(username, convId) {
  if (!username || !convId) return;
  const meta = getSyncMeta(username);
  meta.deletedConvIds[convId] = Date.now();
  saveSyncMeta(username, meta);
}

export function recordClearedAllConversations(username) {
  if (!username) return;
  const meta = getSyncMeta(username);
  meta.clearedConvsAt = Date.now();
  meta.deletedConvIds = {};
  saveSyncMeta(username, meta);
}

export function clearTombstoneForConversation(username, convId) {
  if (!username || !convId) return;
  const meta = getSyncMeta(username);
  if (meta.deletedConvIds[convId]) {
    delete meta.deletedConvIds[convId];
    saveSyncMeta(username, meta);
  }
}

export function recordDeletedMemory(username, mem) {
  if (!username || !mem?.key) return;
  const meta = getSyncMeta(username);
  meta.deletedMemoryKeys[memoryCanonicalKey(mem)] = Date.now();
  saveSyncMeta(username, meta);
}

export function recordClearedAllMemories(username) {
  if (!username) return;
  const meta = getSyncMeta(username);
  meta.clearedMemoriesAt = Date.now();
  meta.deletedMemoryKeys = {};
  saveSyncMeta(username, meta);
}

export function clearTombstoneForMemory(username, mem) {
  if (!username || !mem?.key) return;
  const meta = getSyncMeta(username);
  const k = memoryCanonicalKey(mem);
  if (meta.deletedMemoryKeys[k]) {
    delete meta.deletedMemoryKeys[k];
    saveSyncMeta(username, meta);
  }
}

// =========================================================================
// SNAPSHOT COLLECT & APPLY
// =========================================================================
export async function collectLocalVaultSnapshot(username) {
  const u = String(username || '').trim().toLowerCase();
  const meta = getSyncMeta(u);
  const idbConvs = await idbGetAllConversations(u);
  const compactConvs = (idbConvs || [])
    .filter((c) => !isConversationDeleted(meta, c))
    .slice(0, 40)
    .map((c) => ({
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
  const memories = safeJsonParse(localStorage.getItem(`laf_context_memories_${u}`) || '[]', [])
    .filter((m) => !isMemoryDeleted(meta, m));
  const directives = safeJsonParse(localStorage.getItem(`laf_directives_${u}`) || '[]', []);
  const insights = safeJsonParse(localStorage.getItem(`laf_proactive_v1_${u}`) || '[]', []);
  const cloudAgencyConfig = safeJsonParse(localStorage.getItem(`laf_cloud_agency_cfg_${u}`) || 'null', null);
  const cloudAgencyActions = safeJsonParse(localStorage.getItem(`laf_cloud_agency_actions_${u}`) || '[]', []);

  // Merge localStorage conversations (excluding tombstoned/cleared ones)
  const lsDb = safeJsonParse(localStorage.getItem(`laf_user_db_${u}`) || 'null', null);
  const convMap = new Map();
  if (lsDb && Array.isArray(lsDb.conversations)) {
    lsDb.conversations.forEach((c) => {
      if (c?.id && !isConversationDeleted(meta, c)) convMap.set(c.id, c);
    });
  }
  compactConvs.forEach((c) => {
    if (c?.id && !isConversationDeleted(meta, c)) convMap.set(c.id, c);
  });
  const mergedCompactConvs = Array.from(convMap.values()).slice(0, 40);

  return {
    version: 2,
    updatedAt: new Date().toISOString(),
    syncMeta: meta,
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

  // 0. Merge deletion tombstones FIRST so deleted/cleared items are never resurrected
  const mergedMeta = mergeSyncMeta(getSyncMeta(u), cloudData.syncMeta || emptySyncMeta());
  saveSyncMeta(u, mergedMeta);

  // 1. Sync conversations (purge tombstoned/cleared locally, compare strictly by updatedAt)
  const localConvs = await idbGetAllConversations(u);
  const localMap = new Map();
  const idsToDeleteLocally = [];

  for (const lc of localConvs || []) {
    if (!lc?.id) continue;
    if (isConversationDeleted(mergedMeta, lc)) {
      idsToDeleteLocally.push(lc.id);
    } else {
      localMap.set(lc.id, lc);
    }
  }

  // Also check localStorage DB for any tombstoned items
  const existingDb = safeJsonParse(localStorage.getItem(`laf_user_db_${u}`) || 'null', {
    username,
    createdAt: new Date().toISOString(),
    conversations: [],
    userPreferences: { theme: 'dark', conciseness: 'short' }
  });
  if (Array.isArray(existingDb.conversations)) {
    for (const lc of existingDb.conversations) {
      if (lc?.id && !isConversationDeleted(mergedMeta, lc) && !localMap.has(lc.id)) {
        localMap.set(lc.id, lc);
      }
    }
  }

  if (mergedMeta.clearedConvsAt > 0 && localMap.size === 0 && idsToDeleteLocally.length === (localConvs || []).length && (localConvs || []).length > 0) {
    await idbClearUserConversations(u);
  } else {
    for (const delId of idsToDeleteLocally) {
      await idbDeleteConversation(u, delId);
    }
  }

  if (Array.isArray(cloudData.conversations)) {
    for (const remoteConv of cloudData.conversations) {
      if (!remoteConv?.id || isConversationDeleted(mergedMeta, remoteConv)) continue;
      const local = localMap.get(remoteConv.id);
      const remoteTime = new Date(remoteConv.updatedAt || remoteConv.createdAt || 0).getTime();
      const localTime = local ? new Date(local.updatedAt || local.createdAt || 0).getTime() : 0;
      if (!local || remoteTime > localTime) {
        await idbSaveConversation(u, remoteConv);
        localMap.set(remoteConv.id, remoteConv);
      }
    }
  }

  try {
    const mergedList = Array.from(localMap.values()).sort(
      (a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0)
    );
    existingDb.conversations = mergedList.slice(0, 30);
    localStorage.setItem(`laf_user_db_${u}`, JSON.stringify(existingDb));
  } catch {}

  // 2. Merge Knowledge Graph (avoid triggering re-push echo)
  if (cloudData.knowledgeGraph?.nodes?.length) {
    upsertLocalGraphBatch(u, {
      nodes: cloudData.knowledgeGraph.nodes,
      edges: cloudData.knowledgeGraph.edges || []
    }, { skipCloudSync: true });
  }

  // 3. Merge Context Memories (strictly honoring tombstones & manual precedence)
  const localMem = safeJsonParse(localStorage.getItem(`laf_context_memories_${u}`) || '[]', [])
    .filter((m) => !isMemoryDeleted(mergedMeta, m));
  const remoteMem = Array.isArray(cloudData.contextMemories)
    ? cloudData.contextMemories.filter((m) => !isMemoryDeleted(mergedMeta, m))
    : [];

  const byKey = new Map();
  for (const m of [...localMem, ...remoteMem]) {
    if (!m?.key) continue;
    const k = memoryCanonicalKey(m);
    const existing = byKey.get(k);
    if (!existing) {
      byKey.set(k, m);
      continue;
    }
    const existingManual = existing.source === 'manual';
    const nextManual = m.source === 'manual';
    if (existingManual && !nextManual) continue;
    if (nextManual && !existingManual) {
      byKey.set(k, m);
      continue;
    }
    const existingTs = new Date(existing.updatedAt || existing.createdAt || 0).getTime();
    const nextTs = new Date(m.updatedAt || m.createdAt || 0).getTime();
    if (nextTs >= existingTs) byKey.set(k, m);
  }
  const mergedMemories = Array.from(byKey.values());
  localStorage.setItem(`laf_context_memories_${u}`, JSON.stringify(mergedMemories));
  try {
    existingDb.contextMemories = mergedMemories;
    localStorage.setItem(`laf_user_db_${u}`, JSON.stringify(existingDb));
  } catch {}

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

/**
 * Cancels any pending debounced push and pushes immediately (used on delete & clear-all).
 */
export async function pushUserVaultNow(username) {
  if (!isSupabaseConfigured() || !username || tableMissingFlag) {
    return { synced: false, reason: tableMissingFlag ? 'schema_pending' : 'unconfigured' };
  }
  const key = String(username).trim().toLowerCase();
  if (pushTimers.has(key)) {
    clearTimeout(pushTimers.get(key));
    pushTimers.delete(key);
  }
  return pushUserVaultToSupabase(username);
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
