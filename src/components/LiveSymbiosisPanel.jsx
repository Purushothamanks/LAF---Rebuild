import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  Monitor,
  Camera,
  Eye,
  EyeOff,
  Pause,
  Play,
  Send,
  X,
  AlertTriangle,
  Sparkles,
  Minus,
  Maximize2,
  PictureInPicture2,
  Loader2,
  ImagePlus,
  RefreshCw
} from 'lucide-react';
import { apiUrl } from '../api';
import { analyzeLiveFrameClient } from '../utils/realtimeCognitiveEngine';

const ORB_SIZE = 58;
const VIEWPORT_MARGIN = 14;
const LAF_LOGO_URL = 'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcRgPneYG2HNT8jsgsviQT-3j0Mj4tN_xUqwl9a9KYP9YE5Bu8TVGPXSLDI&s=10';
const LAF_LOGO_FALLBACK = '/logo.png';

function clampOrbPos(x, y) {
  if (typeof window === 'undefined') return { x: 20, y: 20 };
  const maxX = Math.max(VIEWPORT_MARGIN, window.innerWidth - ORB_SIZE - VIEWPORT_MARGIN);
  const maxY = Math.max(VIEWPORT_MARGIN, window.innerHeight - ORB_SIZE - VIEWPORT_MARGIN);
  return {
    x: Math.min(Math.max(VIEWPORT_MARGIN, x), maxX),
    y: Math.min(Math.max(VIEWPORT_MARGIN, y), maxY)
  };
}

function defaultOrbPos() {
  if (typeof window === 'undefined') return { x: 24, y: 24 };
  return clampOrbPos(window.innerWidth - ORB_SIZE - 22, window.innerHeight - ORB_SIZE - 110);
}

/**
 * Live Multimodal Symbiosis Co-Pilot (#1)
 * - Immediately collapses into a compact draggable floating LAF orb once screen/camera sharing starts.
 * - Supports always-on-top Document Picture-in-Picture on desktop Chromium browsers.
 * - Tapping the floating LAF opens a live text Q&A box that captures the current screen and answers directly.
 */
export default function LiveSymbiosisPanel({
  isOpen,
  openSignal = 0,
  onClose,
  token,
  customApiKey,
  onSendObservationToChat
}) {
  const [sourceMode, setSourceMode] = useState('screen'); // 'screen' | 'camera' | 'screenshot'
  const [cameraFacing, setCameraFacing] = useState('environment'); // 'environment' | 'user'
  const [viewMode, setViewMode] = useState('setup'); // 'setup' | 'orb' | 'ask' | 'full'
  const [isCapturing, setIsCapturing] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [isAsking, setIsAsking] = useState(false);
  const [statusText, setStatusText] = useState('Idle — choose a live mode');
  const [observations, setObservations] = useState([]);
  const [userNote, setUserNote] = useState('');
  const [questionInput, setQuestionInput] = useState('');
  const [orbPos, setOrbPos] = useState(defaultOrbPos);
  const [pipContainer, setPipContainer] = useState(null);
  const [pipExpanded, setPipExpanded] = useState(false);
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? (window.visualViewport?.width || window.innerWidth) : 1024,
    h: typeof window !== 'undefined' ? (window.visualViewport?.height || window.innerHeight) : 768
  }));

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const staticImageRef = useRef('');
  const streamRef = useRef(null);
  const prevSampleRef = useRef(null);
  const timerRef = useRef(null);
  const pipWinRef = useRef(null);
  const askInputRef = useRef(null);
  const feedEndRef = useRef(null);
  const dragRef = useRef({ active: false, moved: false, threshold: 6, startX: 0, startY: 0, origX: 0, origY: 0 });
  const lastOpenedAtRef = useRef(0);
  const isCapturingRef = useRef(isCapturing);
  const isPausedRef = useRef(isPaused);
  const isAskingRef = useRef(isAsking);
  const observationsRef = useRef(observations);

  useEffect(() => {
    isCapturingRef.current = isCapturing;
  }, [isCapturing]);

  useEffect(() => {
    if (isOpen && openSignal > 0) {
      setViewMode(isCapturingRef.current ? 'ask' : 'setup');
    }
  }, [openSignal, isOpen]);

  useEffect(() => {
    isPausedRef.current = isPaused;
  }, [isPaused]);

  useEffect(() => {
    isAskingRef.current = isAsking;
  }, [isAsking]);

  useEffect(() => {
    observationsRef.current = observations;
    if (feedEndRef.current) {
      feedEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [observations]);

  useEffect(() => {
    if ((viewMode === 'ask' || pipExpanded) && askInputRef.current) {
      setTimeout(() => askInputRef.current?.focus(), 40);
    }
  }, [viewMode, pipExpanded, pipContainer]);

  useEffect(() => {
    const syncViewport = () => {
      const w = window.visualViewport?.width || window.innerWidth;
      const h = window.visualViewport?.height || window.innerHeight;
      setViewport({ w, h });
      setOrbPos((pos) => clampOrbPos(pos.x, pos.y));
    };
    window.addEventListener('resize', syncViewport);
    window.visualViewport?.addEventListener('resize', syncViewport);
    return () => {
      window.removeEventListener('resize', syncViewport);
      window.visualViewport?.removeEventListener('resize', syncViewport);
    };
  }, []);

  const closePipWindow = useCallback(() => {
    if (pipWinRef.current) {
      try { pipWinRef.current.close(); } catch {}
      pipWinRef.current = null;
    }
    setPipExpanded(false);
    setPipContainer(null);
  }, []);

  const stopCapture = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try { t.stop(); } catch {}
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    staticImageRef.current = '';
    prevSampleRef.current = null;
    closePipWindow();
    setIsCapturing(false);
    setIsPaused(false);
    setIsAsking(false);
    setViewMode('setup');
    setStatusText('Stopped');
  }, [closePipWindow]);

  useEffect(() => {
    if (!isOpen) {
      stopCapture();
    }
    return () => {
      stopCapture();
    };
  }, [isOpen, stopCapture]);

  const computeFrameDelta = (ctx, w, h) => {
    const img = ctx.getImageData(0, 0, w, h).data;
    const sampleSize = 400;
    const step = Math.max(4, Math.floor(img.length / (4 * sampleSize)) * 4);
    const current = [];
    for (let i = 0; i < img.length; i += step) {
      current.push((img[i] + img[i + 1] + img[i + 2]) / 3);
    }
    const prev = prevSampleRef.current;
    prevSampleRef.current = current;
    if (!prev || prev.length !== current.length) return 1;

    let diffCount = 0;
    for (let i = 0; i < current.length; i++) {
      if (Math.abs(current[i] - prev[i]) > 14) diffCount++;
    }
    return diffCount / current.length;
  };

  const grabCurrentFrameDataUrl = (maxWidth = 960, quality = 0.72, checkDelta = false) => {
    if (sourceMode === 'screenshot' && staticImageRef.current) {
      return { skipped: false, dataUrl: staticImageRef.current };
    }
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !video.videoWidth || !video.videoHeight) return null;

    const targetW = Math.min(maxWidth, video.videoWidth);
    const targetH = Math.round((video.videoHeight / video.videoWidth) * targetW);
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, targetW, targetH);

    if (checkDelta) {
      const delta = computeFrameDelta(ctx, targetW, targetH);
      if (delta < 0.04) return { skipped: true };
    }
    return { skipped: false, dataUrl: canvas.toDataURL('image/jpeg', quality) };
  };

  const requestVisionAnalysis = async ({ dataUrl, question = '' }) => {
    const recentObs = observationsRef.current
      .filter((o) => o.role !== 'user')
      .slice(0, 3)
      .map((o) => o.observation);

    let data = null;
    try {
      const res = await fetch(apiUrl('/api/vision/analyze-frame'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          imageBase64: dataUrl,
          mimeType: 'image/jpeg',
          source: sourceMode,
          userNote,
          question,
          recentObservations: recentObs,
          customApiKey
        })
      });
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        data = await res.json();
      }
    } catch {}

    if (!data) {
      data = await analyzeLiveFrameClient({
        imageBase64: dataUrl,
        mimeType: 'image/jpeg',
        source: sourceMode,
        userNote,
        question,
        recentObservations: recentObs,
        customApiKey
      });
    }
    return data;
  };

  const watchScreenSilently = () => {
    if (isPausedRef.current || isAskingRef.current) return;
    const grabbed = grabCurrentFrameDataUrl(640, 0.5, true);
    if (!grabbed) return;
    setStatusText(grabbed.skipped ? 'Watching screen (silent)' : 'Screen updated (ready)');
  };

  const askQuestionText = async (rawText) => {
    const trimmed = String(rawText || '').trim();
    if (!trimmed || isAsking || !isCapturing) return;

    const grabbed = grabCurrentFrameDataUrl(1920, 0.88, false);
    if (!grabbed?.dataUrl) {
      setStatusText('Waiting for screen frame...');
      return;
    }

    setIsAsking(true);
    setStatusText('Reading entire screen...');

    const userEntry = {
      id: `q_${Date.now()}`,
      role: 'user',
      title: 'You asked',
      severity: 'question',
      observation: trimmed,
      time: new Date().toLocaleTimeString()
    };
    setObservations((prev) => [userEntry, ...prev].slice(0, 20));

    try {
      const data = await requestVisionAnalysis({
        dataUrl: grabbed.dataUrl,
        question: trimmed
      });
      const answerText = data?.observation || 'I could not read a clear answer from the current screen. Try again or make sure the window is visible.';
      const aiEntry = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        title: data?.title || 'LAF Live Answer',
        severity: data?.severity || 'tip',
        observation: answerText,
        time: new Date().toLocaleTimeString()
      };
      setObservations((prev) => [aiEntry, ...prev].slice(0, 20));
      setStatusText('Watching screen (silent)');
    } catch (err) {
      setObservations((prev) => [{
        id: `err_${Date.now()}`,
        role: 'assistant',
        title: 'Vision Error',
        severity: 'warning',
        observation: `Could not answer right now: ${err.message}`,
        time: new Date().toLocaleTimeString()
      }, ...prev].slice(0, 20));
      setStatusText('Watching screen (silent)');
    } finally {
      setIsAsking(false);
    }
  };

  const handleAskLive = async (e) => {
    if (e) e.preventDefault();
    const trimmed = questionInput.trim();
    if (!trimmed || isAsking || !isCapturing) return;
    setQuestionInput('');
    await askQuestionText(trimmed);
  };

  const openPipWindow = async (startExpanded = false) => {
    if (typeof window === 'undefined' || !('documentPictureInPicture' in window)) return false;
    if (pipWinRef.current && !pipWinRef.current.closed) {
      try { pipWinRef.current.focus(); } catch {}
      return true;
    }
    try {
      const pipWin = await window.documentPictureInPicture.requestWindow({
        width: startExpanded ? 350 : 132,
        height: startExpanded ? 400 : 132
      });
      pipWin.document.title = 'LAF Live';
      pipWin.document.body.style.margin = '0';
      pipWin.document.body.style.background = '#090d16';
      pipWin.document.body.style.color = '#f8fafc';
      pipWin.document.body.style.fontFamily = 'Inter, system-ui, -apple-system, sans-serif';
      pipWin.document.body.style.overflow = 'hidden';

      const mount = pipWin.document.createElement('div');
      mount.style.height = '100vh';
      mount.style.display = 'flex';
      mount.style.flexDirection = 'column';
      pipWin.document.body.appendChild(mount);

      pipWin.addEventListener('pagehide', () => {
        pipWinRef.current = null;
        setPipExpanded(false);
        setPipContainer(null);
      });

      pipWinRef.current = pipWin;
      setPipExpanded(Boolean(startExpanded));
      setPipContainer(mount);
      setViewMode('orb');
      return true;
    } catch {
      return false;
    }
  };

  const togglePipExpanded = (expand) => {
    setPipExpanded(expand);
    if (pipWinRef.current && !pipWinRef.current.closed) {
      try {
        pipWinRef.current.resizeTo(expand ? 350 : 132, expand ? 400 : 132);
      } catch {}
    }
  };

  const releaseFullscreenForSystemPicker = () => {
    try {
      if (typeof document !== 'undefined' && (document.fullscreenElement || document.webkitFullscreenElement)) {
        document.exitFullscreen?.().catch(() => {});
        document.webkitExitFullscreen?.();
      }
    } catch {}
  };

  const startCapture = async (mode, facingOverride = cameraFacing) => {
    releaseFullscreenForSystemPicker();
    stopCapture();
    setSourceMode(mode);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices) {
      setViewMode('setup');
      setStatusText('Camera/screen requires HTTPS. Use Screen Image below instead.');
      return;
    }

    if (mode === 'screen' && typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
      setViewMode('setup');
      setStatusText('Mobile browsers block direct screen share. Use Camera or Screen Image below.');
      return;
    }

    setStatusText('Requesting permission...');
    try {
      let stream;
      if (mode === 'screen') {
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: {
            displaySurface: 'monitor',
            width: { ideal: 1920 },
            height: { ideal: 1080 },
            frameRate: { ideal: 5, max: 10 }
          },
          audio: false,
          monitorTypeSurfaces: 'include',
          surfaceSwitching: 'include',
          selfBrowserSurface: 'include'
        });
      } else {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: facingOverride }, width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: false
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }
      }

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
        if (!videoRef.current.videoWidth) {
          await new Promise((resolve) => {
            const v = videoRef.current;
            if (!v) return resolve();
            const onReady = () => {
              v.removeEventListener('loadedmetadata', onReady);
              resolve();
            };
            v.addEventListener('loadedmetadata', onReady, { once: true });
            setTimeout(resolve, 900);
          });
        }
      }
      stream.getVideoTracks().forEach((t) => {
        t.onended = () => stopCapture();
      });

      setIsCapturing(true);
      setIsPaused(false);
      setViewMode('orb');
      setStatusText(mode === 'camera' ? 'Camera watching (silent)' : 'Watching screen (silent)');

      // On desktop Chromium, attempt auto always-on-top mini window if user activation is still active
      if (mode === 'screen' && 'documentPictureInPicture' in window && navigator.userActivation?.isActive) {
        openPipWindow();
      }

      // Silently monitor screen updates locally; only respond when the user asks a question
      setTimeout(() => watchScreenSilently(), 800);
      timerRef.current = setInterval(() => watchScreenSilently(), 2500);
    } catch (err) {
      setViewMode('setup');
      const msg = String(err?.message || '');
      if (mode === 'screen' && /not supported|not allowed|permission/i.test(msg)) {
        setStatusText('Screen share unavailable here — use Camera or Screen Image below.');
      } else {
        setStatusText(`Permission declined or unavailable: ${msg}`);
      }
    }
  };

  const handleFlipCamera = async () => {
    const next = cameraFacing === 'environment' ? 'user' : 'environment';
    setCameraFacing(next);
    if (isCapturing && sourceMode === 'camera') {
      await startCapture('camera', next);
      setViewMode('ask');
    }
  };

  const handleScreenshotPicked = (e) => {
    const inputEl = e.target;
    const file = inputEl.files?.[0];
    if (!file) return;
    setStatusText('Loading screen image...');

    const finishLoad = (dataUrl) => {
      if (!dataUrl) {
        setStatusText('Could not read that image. Try another screenshot.');
        return;
      }
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = canvasRef.current;
          if (canvas) {
            const maxW = 1920;
            const w = Math.min(maxW, img.naturalWidth || maxW);
            const h = Math.round(((img.naturalHeight || w) / (img.naturalWidth || w)) * w);
            canvas.width = w;
            canvas.height = h;
            canvas.getContext('2d').drawImage(img, 0, 0, w, h);
            staticImageRef.current = canvas.toDataURL('image/jpeg', 0.88);
          } else {
            staticImageRef.current = dataUrl;
          }
          if (streamRef.current) {
            streamRef.current.getTracks().forEach((t) => { try { t.stop(); } catch {} });
            streamRef.current = null;
          }
          if (timerRef.current) {
            clearInterval(timerRef.current);
            timerRef.current = null;
          }
          setSourceMode('screenshot');
          setIsCapturing(true);
          setIsPaused(false);
          setViewMode('orb');
          setStatusText('Screenshot ready (tap LAF logo to ask)');
        } catch {
          setStatusText('Could not process screenshot. Try another image.');
        } finally {
          try { inputEl.value = ''; } catch {}
        }
      };
      img.onerror = () => {
        setStatusText('Unsupported image format. Please choose a PNG or JPG screenshot.');
        try { inputEl.value = ''; } catch {}
      };
      img.src = dataUrl;
    };

    const reader = new FileReader();
    reader.onload = () => finishLoad(String(reader.result || ''));
    reader.onerror = () => {
      try {
        finishLoad(URL.createObjectURL(file));
      } catch {
        setStatusText('Failed to load screenshot file.');
      }
    };
    reader.readAsDataURL(file);
  };

  const openAskFromOrb = () => {
    const now = Date.now();
    if (now - lastOpenedAtRef.current < 180) return;
    lastOpenedAtRef.current = now;
    setViewMode('ask');
  };

  // Drag handlers for floating LAF orb (larger touch threshold so mobile taps always open chat)
  const handleOrbPointerDown = (e) => {
    if (e.button !== undefined && e.button !== 0 && e.pointerType !== 'touch') return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = {
      active: true,
      moved: false,
      threshold: e.pointerType === 'touch' ? 14 : 6,
      startX: e.clientX,
      startY: e.clientY,
      origX: orbPos.x,
      origY: orbPos.y
    };
  };

  const handleOrbPointerMove = (e) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    const thresh = dragRef.current.threshold || 6;
    if (Math.abs(dx) > thresh || Math.abs(dy) > thresh) {
      dragRef.current.moved = true;
    }
    if (dragRef.current.moved) {
      setOrbPos(clampOrbPos(dragRef.current.origX + dx, dragRef.current.origY + dy));
    }
  };

  const handleOrbPointerUp = () => {
    if (!dragRef.current.active) return;
    const wasMoved = dragRef.current.moved;
    dragRef.current.active = false;
    if (!wasMoved) {
      openAskFromOrb();
    }
  };

  const handleOrbClick = () => {
    if (!dragRef.current.moved) {
      openAskFromOrb();
    }
  };

  const handleOrbPointerCancel = () => {
    dragRef.current.active = false;
  };

  if (!isOpen) return null;

  const canPip = typeof window !== 'undefined' && 'documentPictureInPicture' in window;
  const canScreenShare = typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function');
  const canCamera = typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');
  const isMobileViewport = viewport.w <= 640;

  const computeAskCardPosition = () => {
    if (typeof window === 'undefined') return { right: '18px', bottom: '88px' };
    if (viewport.w <= 640) {
      return {
        left: '12px',
        top: '12px',
        width: `${Math.max(260, viewport.w - 24)}px`,
        maxHeight: `${Math.max(220, viewport.h - 24)}px`
      };
    }
    const cardW = Math.min(340, viewport.w - 24);
    const cardH = Math.min(400, viewport.h - 32);
    let left = orbPos.x + ORB_SIZE - cardW;
    if (left < 12) left = orbPos.x;
    left = Math.min(Math.max(12, left), Math.max(12, viewport.w - cardW - 12));

    let top = orbPos.y - cardH - 10;
    if (top < 12) top = orbPos.y + ORB_SIZE + 10;
    top = Math.min(Math.max(12, top), Math.max(12, viewport.h - cardH - 12));
    return { left: `${left}px`, top: `${top}px`, width: `${cardW}px`, maxHeight: `${cardH}px` };
  };

  const renderFeed = (compact = false) => {
    const ordered = [...observations].reverse();
    if (ordered.length === 0) {
      return (
        <div style={{ color: '#94a3b8', fontSize: compact ? '0.73rem' : '0.76rem', padding: compact ? '12px 6px' : '16px 8px', textAlign: 'center', lineHeight: '1.45' }}>
          LAF can see your {sourceMode === 'screen' ? 'shared screen' : sourceMode === 'screenshot' ? 'screen image' : 'camera'}. Type any doubt below to ask live!
        </div>
      );
    }

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
        {ordered.map((obs) => {
          const isUser = obs.role === 'user';
          return (
            <div
              key={obs.id}
              style={{
                padding: '7px 10px',
                borderRadius: '10px',
                background: isUser ? 'rgba(37, 99, 235, 0.22)' : 'rgba(255, 255, 255, 0.05)',
                border: isUser ? '1px solid rgba(59, 130, 246, 0.4)' : '1px solid rgba(255, 255, 255, 0.08)',
                borderLeft: !isUser
                  ? `3px solid ${obs.severity === 'bug' || obs.severity === 'warning' ? '#f59e0b' : '#38bdf8'}`
                  : undefined,
                alignSelf: isUser ? 'flex-end' : 'stretch',
                maxWidth: isUser ? '88%' : '100%'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '2px', gap: '6px' }}>
                <span style={{ fontSize: '0.7rem', fontWeight: '700', color: isUser ? '#93c5fd' : '#fff', display: 'flex', alignItems: 'center', gap: '4px' }}>
                  {!isUser && (obs.severity === 'bug'
                    ? <AlertTriangle style={{ width: '11px', color: '#f59e0b' }} />
                    : <Sparkles style={{ width: '11px', color: '#38bdf8' }} />)}
                  {obs.title}
                </span>
                <span style={{ fontSize: '0.62rem', color: '#64748b' }}>{obs.time}</span>
              </div>
              <div style={{ fontSize: '0.75rem', color: '#e2e8f0', lineHeight: '1.42', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                {obs.observation}
              </div>
              {!isUser && onSendObservationToChat && (
                <button
                  type="button"
                  onClick={() => onSendObservationToChat(`Regarding live ${sourceMode} "${obs.title}": ${obs.observation}`)}
                  style={{
                    marginTop: '5px',
                    background: 'rgba(59,130,246,0.18)',
                    border: '1px solid rgba(59,130,246,0.35)',
                    borderRadius: '6px',
                    padding: '2px 7px',
                    color: '#60a5fa',
                    fontSize: '0.68rem',
                    fontWeight: '600',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px'
                  }}
                >
                  <Send style={{ width: '10px' }} /> Send to Chat
                </button>
              )}
            </div>
          );
        })}
        <div ref={feedEndRef} />
      </div>
    );
  };

  const renderAskForm = () => (
    <form onSubmit={handleAskLive} style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
      <input
        ref={askInputRef}
        type="text"
        value={questionInput}
        onChange={(e) => setQuestionInput(e.target.value)}
        placeholder="Ask LAF about your screen..."
        disabled={isAsking}
        style={{
          flex: 1,
          minWidth: 0,
          background: 'rgba(5, 8, 17, 0.85)',
          border: '1px solid rgba(79, 117, 255, 0.38)',
          borderRadius: '10px',
          padding: '8px 10px',
          color: '#f8fafc',
          fontSize: '0.78rem',
          outline: 'none'
        }}
      />
      <button
        type="submit"
        disabled={isAsking || !questionInput.trim()}
        title="Ask LAF"
        style={{
          width: '34px',
          height: '34px',
          borderRadius: '50%',
          border: 'none',
          background: questionInput.trim() && !isAsking ? '#2563eb' : 'rgba(59, 130, 246, 0.25)',
          color: '#fff',
          cursor: questionInput.trim() && !isAsking ? 'pointer' : 'default',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0
        }}
      >
        {isAsking ? <Loader2 style={{ width: '15px', animation: 'spin 1s linear infinite' }} /> : <Send style={{ width: '14px' }} />}
      </button>
    </form>
  );

  const inPageContent = (
    <>
      {/* Persistent off-screen video & canvas (kept non-tiny & non-negative zIndex so mobile decoders stay active) */}
      <video
        ref={videoRef}
        autoPlay
        muted
        playsInline
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          width: '64px',
          height: '64px',
          opacity: 0.01,
          pointerEvents: 'none',
          zIndex: 1
        }}
      />
      <canvas ref={canvasRef} style={{ display: 'none' }} />

      {/* Always-On-Top Desktop Picture-in-Picture Floating Window (opens as Logo; click to open chat) */}
      {pipContainer && createPortal(
        !pipExpanded ? (
          <div
            style={{
              height: '100vh',
              width: '100vw',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'radial-gradient(circle at center, #111a2e 0%, #090d16 100%)',
              position: 'relative',
              userSelect: 'none'
            }}
          >
            <button
              type="button"
              onClick={() => { stopCapture(); onClose(); }}
              title="Stop Sharing"
              style={{
                position: 'absolute',
                top: '6px',
                right: '6px',
                width: '20px',
                height: '20px',
                borderRadius: '50%',
                background: 'rgba(239,68,68,0.18)',
                border: '1px solid rgba(239,68,68,0.4)',
                color: '#fca5a5',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 0
              }}
            >
              <X style={{ width: '11px', height: '11px' }} />
            </button>

            <button
              type="button"
              onClick={() => togglePipExpanded(true)}
              title="Click LAF Logo to ask about your screen"
              style={{
                width: '68px',
                height: '68px',
                borderRadius: '50%',
                padding: 0,
                background: '#0b1222',
                border: '2.5px solid #34d399',
                boxShadow: '0 0 22px rgba(59, 130, 246, 0.55)',
                cursor: 'pointer',
                position: 'relative',
                overflow: 'visible',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <img
                src={LAF_LOGO_URL}
                alt="LAF"
                onError={(e) => { e.currentTarget.src = LAF_LOGO_FALLBACK; }}
                style={{ width: '100%', height: '100%', borderRadius: '50%', objectFit: 'cover', display: 'block' }}
              />
              <span
                style={{
                  position: 'absolute',
                  bottom: '1px',
                  right: '1px',
                  width: '13px',
                  height: '13px',
                  borderRadius: '50%',
                  background: isPaused ? '#f59e0b' : '#10b981',
                  border: '2px solid #090d16'
                }}
              />
            </button>
            <span style={{ fontSize: '0.64rem', color: '#93c5fd', fontWeight: '600', marginTop: '6px', letterSpacing: '0.2px' }}>
              Tap LAF to Ask
            </span>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', background: '#090d16', color: '#f8fafc' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 10px', borderBottom: '1px solid rgba(79,117,255,0.28)', background: '#0f1523' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '7px', minWidth: 0 }}>
                <img
                  src={LAF_LOGO_URL}
                  alt="LAF"
                  onError={(e) => { e.currentTarget.src = LAF_LOGO_FALLBACK; }}
                  style={{ width: '20px', height: '20px', borderRadius: '50%', objectFit: 'cover', border: '1.5px solid #34d399', flexShrink: 0 }}
                />
                <span style={{ fontSize: '0.78rem', fontWeight: '700', whiteSpace: 'nowrap' }}>LAF Live</span>
                <span style={{ fontSize: '0.65rem', color: '#94a3b8', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{statusText}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <button
                  type="button"
                  onClick={() => togglePipExpanded(false)}
                  title="Minimize to LAF Logo"
                  style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '3px', display: 'flex' }}
                >
                  <Minus style={{ width: '14px', height: '14px' }} />
                </button>
                <button
                  type="button"
                  onClick={() => { stopCapture(); onClose(); }}
                  title="Stop Sharing"
                  style={{ background: 'rgba(239,68,68,0.16)', border: '1px solid rgba(239,68,68,0.35)', borderRadius: '6px', color: '#fca5a5', fontSize: '0.66rem', fontWeight: '600', padding: '2px 6px', cursor: 'pointer' }}
                >
                  Stop
                </button>
              </div>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: '8px 10px' }}>
              {renderFeed(true)}
            </div>

            <div style={{ padding: '8px 10px', borderTop: '1px solid rgba(255,255,255,0.08)', background: '#0f1523' }}>
              {renderAskForm()}
            </div>
          </div>
        ),
        pipContainer
      )}

      {/* 1. Compact Floating LAF Logo (default immediately after sharing starts) */}
      {isCapturing && viewMode === 'orb' && (
        <div
          onPointerDown={handleOrbPointerDown}
          onPointerMove={handleOrbPointerMove}
          onPointerUp={handleOrbPointerUp}
          onPointerCancel={handleOrbPointerCancel}
          onClick={handleOrbClick}
          title={pipContainer ? 'LAF Logo floating on desktop (click to open in-app chat)' : 'Click LAF Logo to ask about your screen • Drag to move'}
          style={{
            position: 'fixed',
            left: `${orbPos.x}px`,
            top: `${orbPos.y}px`,
            width: `${ORB_SIZE}px`,
            height: `${ORB_SIZE}px`,
            borderRadius: '50%',
            background: '#0b1222',
            border: `2.5px solid ${isAsking ? '#60a5fa' : '#34d399'}`,
            boxShadow: '0 8px 28px rgba(0, 0, 0, 0.7), 0 0 20px rgba(59, 130, 246, 0.6)',
            zIndex: 9995,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            userSelect: 'none',
            touchAction: 'none',
            overflow: 'visible'
          }}
        >
          <img
            src={LAF_LOGO_URL}
            alt="LAF Logo"
            draggable={false}
            onError={(e) => { e.currentTarget.src = LAF_LOGO_FALLBACK; }}
            style={{
              width: '100%',
              height: '100%',
              borderRadius: '50%',
              objectFit: 'cover',
              pointerEvents: 'none',
              display: 'block'
            }}
          />

          {/* Live green indicator dot */}
          <span
            style={{
              position: 'absolute',
              bottom: '1px',
              right: '1px',
              width: '13px',
              height: '13px',
              borderRadius: '50%',
              background: isPaused ? '#f59e0b' : '#10b981',
              border: '2px solid #090d16',
              boxShadow: isPaused ? 'none' : '0 0 8px #10b981'
            }}
          />

          {/* Quick 1-tap Pop-Out over all apps */}
          {canPip && !pipContainer && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                openPipWindow(false);
              }}
              title="Float LAF Logo over all apps & system"
              style={{
                position: 'absolute',
                top: '-5px',
                right: '-5px',
                width: '22px',
                height: '22px',
                borderRadius: '50%',
                background: '#2563eb',
                border: '1.5px solid #090d16',
                color: '#fff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                padding: 0,
                boxShadow: '0 2px 8px rgba(0,0,0,0.5)'
              }}
            >
              <PictureInPicture2 style={{ width: '11px', height: '11px' }} />
            </button>
          )}
        </div>
      )}

      {/* 2. Compact Touch-to-Ask Floating Bubble */}
      {isCapturing && viewMode === 'ask' && (
        <div
          style={{
            position: 'fixed',
            ...computeAskCardPosition(),
            background: 'rgba(13, 18, 30, 0.96)',
            border: '1px solid rgba(79, 117, 255, 0.5)',
            borderRadius: '16px',
            boxShadow: '0 18px 46px rgba(0, 0, 0, 0.75)',
            backdropFilter: 'blur(14px)',
            zIndex: 9995,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '9px 12px', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '7px', minWidth: 0 }}>
              <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: isAsking ? '#60a5fa' : '#34d399', flexShrink: 0 }} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: '0.8rem', fontWeight: '700', color: '#fff', lineHeight: '1.15' }}>LAF Live Co-Pilot</div>
                <div style={{ fontSize: '0.66rem', color: '#94a3b8', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{statusText}</div>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
              {sourceMode === 'camera' && (
                <button
                  type="button"
                  onClick={handleFlipCamera}
                  title="Switch Front / Rear Camera"
                  style={{ background: 'rgba(59,130,246,0.16)', border: '1px solid rgba(59,130,246,0.35)', borderRadius: '6px', color: '#93c5fd', cursor: 'pointer', padding: '4px', display: 'flex' }}
                >
                  <RefreshCw style={{ width: '13px', height: '13px' }} />
                </button>
              )}
              {sourceMode === 'screenshot' && (
                <label
                  onClick={releaseFullscreenForSystemPicker}
                  title="Pick New Screen Image"
                  style={{ background: 'rgba(59,130,246,0.16)', border: '1px solid rgba(59,130,246,0.35)', borderRadius: '6px', color: '#93c5fd', cursor: 'pointer', padding: '4px', display: 'flex', position: 'relative', overflow: 'hidden' }}
                >
                  <ImagePlus style={{ width: '13px', height: '13px' }} />
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleScreenshotPicked}
                    style={{ position: 'absolute', inset: 0, opacity: 0, width: '100%', height: '100%', cursor: 'pointer' }}
                  />
                </label>
              )}
              {canPip && (
                <button
                  type="button"
                  onClick={() => openPipWindow(false)}
                  title="Float LAF Logo Over All Apps"
                  style={{ background: 'rgba(59,130,246,0.16)', border: '1px solid rgba(59,130,246,0.35)', borderRadius: '6px', color: '#93c5fd', cursor: 'pointer', padding: '4px', display: 'flex' }}
                >
                  <PictureInPicture2 style={{ width: '13px', height: '13px' }} />
                </button>
              )}
              <button
                type="button"
                onClick={() => setViewMode('full')}
                title="Expand controls & preview"
                style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '4px', display: 'flex' }}
              >
                <Maximize2 style={{ width: '13px', height: '13px' }} />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('orb')}
                title="Minimize to floating LAF orb"
                style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '4px', display: 'flex' }}
              >
                <Minus style={{ width: '14px', height: '14px' }} />
              </button>
              <button
                type="button"
                onClick={() => { stopCapture(); onClose(); }}
                title="Stop sharing & close"
                style={{ background: 'transparent', border: 'none', color: '#f87171', cursor: 'pointer', padding: '4px', display: 'flex' }}
              >
                <X style={{ width: '14px', height: '14px' }} />
              </button>
            </div>
          </div>

          <div style={{ padding: '10px', flex: 1, maxHeight: isMobileViewport ? '46vh' : '225px', overflowY: 'auto' }}>
            {renderFeed(true)}
          </div>

          <div style={{ padding: '8px 10px', borderTop: '1px solid rgba(255,255,255,0.08)', background: 'rgba(9, 13, 22, 0.85)' }}>
            {renderAskForm()}
          </div>
        </div>
      )}

      {/* 3. Setup / Full Expanded Card */}
      {(!isCapturing || viewMode === 'full') && (
        <div
          style={{
            position: 'fixed',
            ...(isMobileViewport
              ? { left: '12px', right: '12px', bottom: '92px', width: 'auto' }
              : { right: '18px', bottom: '88px', width: '340px', maxWidth: 'calc(100vw - 28px)' }),
            maxHeight: '72vh',
            background: 'rgba(13, 18, 30, 0.96)',
            border: '1px solid rgba(79, 117, 255, 0.45)',
            borderRadius: '16px',
            boxShadow: '0 20px 50px rgba(0, 0, 0, 0.7)',
            backdropFilter: 'blur(14px)',
            zIndex: 9990,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Eye style={{ width: '16px', color: isCapturing ? '#34d399' : '#60a5fa' }} />
              <span style={{ fontSize: '0.84rem', fontWeight: '700', color: '#fff' }}>Live Symbiosis Co-Pilot</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
              {isCapturing && (
                <button
                  type="button"
                  onClick={() => setViewMode('orb')}
                  title="Minimize to floating LAF orb"
                  style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '3px', display: 'flex' }}
                >
                  <Minus style={{ width: '15px' }} />
                </button>
              )}
              <button
                type="button"
                onClick={() => { stopCapture(); onClose(); }}
                style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '3px', display: 'flex' }}
              >
                <X style={{ width: '16px' }} />
              </button>
            </div>
          </div>

          <div style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '8px', overflowY: 'auto' }}>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              {canScreenShare && (
                <button
                  type="button"
                  onClick={() => startCapture('screen')}
                  style={{
                    flex: 1,
                    minWidth: '105px',
                    padding: '8px 10px',
                    borderRadius: '8px',
                    border: '1px solid rgba(79,117,255,0.5)',
                    background: isCapturing && sourceMode === 'screen' ? 'rgba(59,130,246,0.32)' : 'rgba(59,130,246,0.16)',
                    color: '#fff',
                    fontSize: '0.77rem',
                    fontWeight: '600',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '5px'
                  }}
                >
                  <Monitor style={{ width: '13px' }} /> Share Screen
                </button>
              )}
              {canCamera && (
                <button
                  type="button"
                  onClick={() => startCapture('camera')}
                  style={{
                    flex: 1,
                    minWidth: '95px',
                    padding: '8px 10px',
                    borderRadius: '8px',
                    border: '1px solid rgba(79,117,255,0.4)',
                    background: isCapturing && sourceMode === 'camera' ? 'rgba(59,130,246,0.28)' : 'rgba(255,255,255,0.06)',
                    color: '#fff',
                    fontSize: '0.77rem',
                    fontWeight: '600',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '5px'
                  }}
                >
                  <Camera style={{ width: '13px' }} /> {canScreenShare ? 'Camera' : 'Live Camera'}
                </button>
              )}
              <label
                onClick={releaseFullscreenForSystemPicker}
                style={{
                  flex: 1,
                  minWidth: '105px',
                  padding: '8px 10px',
                  borderRadius: '8px',
                  border: '1px solid rgba(52,211,153,0.45)',
                  background: isCapturing && sourceMode === 'screenshot' ? 'rgba(16,185,129,0.28)' : 'rgba(16,185,129,0.12)',
                  color: '#fff',
                  fontSize: '0.77rem',
                  fontWeight: '600',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '5px',
                  position: 'relative',
                  overflow: 'hidden'
                }}
              >
                <ImagePlus style={{ width: '13px' }} /> Screen Image
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleScreenshotPicked}
                  style={{ position: 'absolute', inset: 0, opacity: 0, width: '100%', height: '100%', cursor: 'pointer' }}
                />
              </label>
              {isCapturing && sourceMode !== 'screenshot' && (
                <button
                  type="button"
                  onClick={() => setIsPaused(!isPaused)}
                  title={isPaused ? 'Resume watching' : 'Pause watching'}
                  style={{
                    padding: '6px 9px',
                    borderRadius: '8px',
                    border: '1px solid rgba(255,255,255,0.12)',
                    background: 'rgba(255,255,255,0.05)',
                    color: '#cbd5e1',
                    cursor: 'pointer'
                  }}
                >
                  {isPaused ? <Play style={{ width: '13px' }} /> : <Pause style={{ width: '13px' }} />}
                </button>
              )}
            </div>

            {!isCapturing && (
              <div style={{ color: '#94a3b8', fontSize: '0.74rem', padding: '12px', textAlign: 'center', borderRadius: '10px', background: '#050811', border: '1px solid rgba(255,255,255,0.07)', lineHeight: '1.45' }}>
                <EyeOff style={{ width: '18px', margin: '0 auto 6px auto', opacity: 0.65, display: 'block' }} />
                {canScreenShare
                  ? <>Pick <strong>Entire Screen</strong> to let LAF see your whole system &amp; apps. LAF minimizes to a floating logo—click it anytime to open the chat box.</>
                  : <>Mobile browsers restrict background screen recording. Use <strong>Live Camera</strong> or pick a <strong>Screen Image</strong>—LAF shrinks to a floating logo you can tap anytime to ask.</>}
              </div>
            )}

            {isCapturing && (
              <>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <input
                    type="text"
                    value={userNote}
                    onChange={(e) => setUserNote(e.target.value)}
                    placeholder="Background focus hint (optional)..."
                    style={{
                      flex: 1,
                      background: 'rgba(0,0,0,0.4)',
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: '8px',
                      padding: '6px 10px',
                      color: '#fff',
                      fontSize: '0.75rem',
                      outline: 'none'
                    }}
                  />
                  <button
                    type="button"
                    disabled={isAsking}
                    onClick={() => askQuestionText('Read the entire visible page or window and summarize what is shown, including any errors or important details.')}
                    style={{
                      padding: '6px 10px',
                      borderRadius: '8px',
                      border: 'none',
                      background: isAsking ? 'rgba(59,130,246,0.35)' : '#2563eb',
                      color: '#fff',
                      fontSize: '0.73rem',
                      fontWeight: '600',
                      cursor: isAsking ? 'default' : 'pointer'
                    }}
                  >
                    Read Page
                  </button>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.71rem', color: '#94a3b8' }}>
                  <span>Status: <strong style={{ color: '#60a5fa' }}>{statusText}</strong></span>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    {canPip && (
                      <button
                        type="button"
                        onClick={() => openPipWindow(false)}
                        style={{ background: 'rgba(59,130,246,0.16)', border: '1px solid rgba(59,130,246,0.35)', borderRadius: '6px', color: '#93c5fd', fontSize: '0.69rem', padding: '2px 7px', cursor: 'pointer' }}
                      >
                        Float on Top
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setViewMode('orb')}
                      style={{ background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.15)', borderRadius: '6px', color: '#e2e8f0', fontSize: '0.69rem', padding: '2px 7px', cursor: 'pointer' }}
                    >
                      Minimize Orb
                    </button>
                  </div>
                </div>

                <div style={{ maxHeight: '190px', overflowY: 'auto' }}>
                  {renderFeed(false)}
                </div>

                {renderAskForm()}
              </>
            )}

            {!isCapturing && statusText && statusText !== 'Idle — choose a live mode' && statusText !== 'Idle — choose Screen or Camera' && statusText !== 'Stopped' && (
              <div style={{ fontSize: '0.71rem', color: '#94a3b8' }}>
                Status: <strong style={{ color: '#60a5fa' }}>{statusText}</strong>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );

  return typeof document !== 'undefined' && document.body
    ? createPortal(inPageContent, document.body)
    : inPageContent;
}
