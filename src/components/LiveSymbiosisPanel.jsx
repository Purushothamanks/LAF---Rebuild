import React, { useState, useRef, useEffect } from 'react';
import { Monitor, Camera, Eye, EyeOff, Pause, Play, Send, X, AlertTriangle, Sparkles } from 'lucide-react';
import { apiUrl } from '../api';
import { analyzeLiveFrameClient } from '../utils/realtimeCognitiveEngine';

/**
 * Live Multimodal Symbiosis Co-Pilot (#1)
 * Captures browser screen (getDisplayMedia) or webcam (getUserMedia) frames,
 * applies offscreen canvas luma pixel-diff debouncing, and sends keyframes to
 * /api/vision/analyze-frame only when meaningful visual change occurs.
 */
export default function LiveSymbiosisPanel({
  isOpen,
  onClose,
  token,
  customApiKey,
  onSendObservationToChat
}) {
  const [sourceMode, setSourceMode] = useState('screen'); // 'screen' | 'camera'
  const [isCapturing, setIsCapturing] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [statusText, setStatusText] = useState('Idle — choose Screen or Camera');
  const [observations, setObservations] = useState([]);
  const [userNote, setUserNote] = useState('');

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const prevSampleRef = useRef(null);
  const timerRef = useRef(null);
  const inFlightRef = useRef(false);

  const stopCapture = () => {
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
    prevSampleRef.current = null;
    setIsCapturing(false);
    setIsPaused(false);
    setStatusText('Stopped');
  };

  useEffect(() => {
    if (!isOpen && isCapturing) {
      stopCapture();
    }
    return () => {
      stopCapture();
    };
  }, [isOpen]);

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

  const captureAndAnalyze = async (force = false) => {
    if (isPaused || inFlightRef.current || !videoRef.current || !canvasRef.current) return;
    const video = videoRef.current;
    if (!video.videoWidth || !video.videoHeight) return;

    const targetW = Math.min(960, video.videoWidth);
    const targetH = Math.round((video.videoHeight / video.videoWidth) * targetW);
    const canvas = canvasRef.current;
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, targetW, targetH);

    const delta = computeFrameDelta(ctx, targetW, targetH);
    if (!force && delta < 0.04) {
      setStatusText('Watching (no visual change)');
      return;
    }

    inFlightRef.current = true;
    setStatusText('Analyzing frame...');
    try {
      const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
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
            recentObservations: observations.slice(0, 3).map((o) => o.observation),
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
          recentObservations: observations.slice(0, 3).map((o) => o.observation),
          customApiKey
        });
      }

      if (data && data.success) {
        if (data.observation) {
          setObservations((prev) => [{
            id: `${Date.now()}`,
            title: data.title || 'Live Observation',
            severity: data.severity || 'tip',
            observation: data.observation,
            time: new Date().toLocaleTimeString()
          }, ...prev].slice(0, 12));
          setStatusText('Observation logged');
        } else {
          setStatusText('Watching (all clear)');
        }
      }
    } catch (err) {
      setStatusText(`Vision note: ${err.message}`);
    } finally {
      inFlightRef.current = false;
    }
  };

  const startCapture = async (mode) => {
    stopCapture();
    setSourceMode(mode);
    setStatusText('Requesting capture permission...');
    try {
      const stream = mode === 'screen'
        ? await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5 }, audio: false })
        : await navigator.mediaDevices.getUserMedia({ video: { width: 960, height: 540 }, audio: false });

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      stream.getVideoTracks().forEach((t) => {
        t.onended = () => stopCapture();
      });

      setIsCapturing(true);
      setIsPaused(false);
      setStatusText('Live Symbiosis Active (debounced 2.5s)');
      setTimeout(() => captureAndAnalyze(true), 800);
      timerRef.current = setInterval(() => captureAndAnalyze(false), 2600);
    } catch (err) {
      setStatusText(`Permission declined or unavailable: ${err.message}`);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      style={{
        position: 'fixed',
        right: '18px',
        bottom: '88px',
        width: '360px',
        maxWidth: 'calc(100vw - 28px)',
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
        <button type="button" onClick={() => { stopCapture(); onClose(); }} style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer' }}>
          <X style={{ width: '16px' }} />
        </button>
      </div>

      <div style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '8px', overflowY: 'auto' }}>
        <div style={{ display: 'flex', gap: '6px' }}>
          <button
            type="button"
            onClick={() => startCapture('screen')}
            style={{
              flex: 1,
              padding: '6px 10px',
              borderRadius: '8px',
              border: '1px solid rgba(79,117,255,0.4)',
              background: isCapturing && sourceMode === 'screen' ? 'rgba(59,130,246,0.28)' : 'rgba(255,255,255,0.04)',
              color: '#fff',
              fontSize: '0.76rem',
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
          <button
            type="button"
            onClick={() => startCapture('camera')}
            style={{
              flex: 1,
              padding: '6px 10px',
              borderRadius: '8px',
              border: '1px solid rgba(79,117,255,0.4)',
              background: isCapturing && sourceMode === 'camera' ? 'rgba(59,130,246,0.28)' : 'rgba(255,255,255,0.04)',
              color: '#fff',
              fontSize: '0.76rem',
              fontWeight: '600',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '5px'
            }}
          >
            <Camera style={{ width: '13px' }} /> Camera
          </button>
          {isCapturing && (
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

        <div style={{ position: 'relative', borderRadius: '10px', overflow: 'hidden', background: '#050811', border: '1px solid rgba(255,255,255,0.07)', minHeight: '110px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <video ref={videoRef} muted playsInline style={{ width: '100%', maxHeight: '150px', objectFit: 'cover', display: isCapturing ? 'block' : 'none' }} />
          {!isCapturing && (
            <div style={{ color: '#64748b', fontSize: '0.76rem', padding: '18px', textAlign: 'center' }}>
              <EyeOff style={{ width: '20px', margin: '0 auto 6px auto', opacity: 0.6 }} />
              Stream screen or camera for debounced over-the-shoulder bug & UI spotting.
            </div>
          )}
          <canvas ref={canvasRef} style={{ display: 'none' }} />
        </div>

        <div style={{ display: 'flex', gap: '6px' }}>
          <input
            type="text"
            value={userNote}
            onChange={(e) => setUserNote(e.target.value)}
            placeholder="Focus hint (e.g., check CSS alignment)..."
            style={{
              flex: 1,
              background: 'rgba(0,0,0,0.4)',
              border: '1px solid rgba(255,255,255,0.12)',
              borderRadius: '8px',
              padding: '6px 10px',
              color: '#fff',
              fontSize: '0.76rem',
              outline: 'none'
            }}
          />
          {isCapturing && (
            <button
              type="button"
              onClick={() => captureAndAnalyze(true)}
              style={{
                padding: '6px 10px',
                borderRadius: '8px',
                border: 'none',
                background: '#2563eb',
                color: '#fff',
                fontSize: '0.74rem',
                fontWeight: '600',
                cursor: 'pointer'
              }}
            >
              Inspect Now
            </button>
          )}
        </div>

        <div style={{ fontSize: '0.71rem', color: '#94a3b8' }}>
          Status: <strong style={{ color: '#60a5fa' }}>{statusText}</strong>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '190px', overflowY: 'auto' }}>
          {observations.map((obs) => (
            <div
              key={obs.id}
              style={{
                padding: '8px 10px',
                borderRadius: '8px',
                background: 'rgba(255,255,255,0.04)',
                borderLeft: `3px solid ${obs.severity === 'bug' || obs.severity === 'warning' ? '#f59e0b' : '#38bdf8'}`
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '3px' }}>
                <span style={{ fontSize: '0.75rem', fontWeight: '700', color: '#fff', display: 'flex', alignItems: 'center', gap: '4px' }}>
                  {obs.severity === 'bug' ? <AlertTriangle style={{ width: '12px', color: '#f59e0b' }} /> : <Sparkles style={{ width: '12px', color: '#38bdf8' }} />}
                  {obs.title}
                </span>
                <span style={{ fontSize: '0.65rem', color: '#64748b' }}>{obs.time}</span>
              </div>
              <div style={{ fontSize: '0.75rem', color: '#cbd5e1', lineHeight: '1.4', marginBottom: '6px' }}>
                {obs.observation}
              </div>
              {onSendObservationToChat && (
                <button
                  type="button"
                  onClick={() => onSendObservationToChat(`Regarding live screen observation "${obs.title}": ${obs.observation}`)}
                  style={{
                    background: 'rgba(59,130,246,0.18)',
                    border: '1px solid rgba(59,130,246,0.35)',
                    borderRadius: '6px',
                    padding: '3px 8px',
                    color: '#60a5fa',
                    fontSize: '0.7rem',
                    fontWeight: '600',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px'
                  }}
                >
                  <Send style={{ width: '11px' }} /> Discuss in Chat
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
