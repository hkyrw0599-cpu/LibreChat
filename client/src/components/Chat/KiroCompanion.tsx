import { useCallback, useEffect, useRef, useState } from 'react';
import './KiroCompanion.css';

const greeting = 'أهلاً! أنا كيرو. اسألني أي سؤال، وأنا هنا لمساعدتك.';

export default function KiroCompanion() {
  const [speaking, setSpeaking] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraOpen(false);
  }, []);

  useEffect(() => () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  const speakGreeting = useCallback(() => {
    if (!('speechSynthesis' in window)) {
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(greeting);
    utterance.lang = 'ar-EG';
    utterance.rate = 0.96;
    utterance.onstart = () => setSpeaking(true);
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    window.speechSynthesis.speak(utterance);
  }, []);

  const toggleCamera = useCallback(async () => {
    if (cameraOpen) {
      stopCamera();
      return;
    }
    setCameraError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('الكاميرا غير مدعومة في هذا المتصفح أو تحتاج إلى اتصال آمن HTTPS.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraOpen(true);
    } catch {
      setCameraError('لم يتم السماح بالكاميرا. راجع إذن الكاميرا في المتصفح.');
    }
  }, [cameraOpen, stopCamera]);

  return (
    <section className="kiro-companion" aria-label="KIRO AI assistant">
      <div className="kiro-orbit kiro-orbit-one" />
      <div className="kiro-orbit kiro-orbit-two" />
      <div className={`kiro-robot ${speaking ? 'is-speaking' : ''}`} aria-hidden="true">
        <div className="kiro-aura" />
        <div className="kiro-antenna"><i /></div>
        <div className="kiro-head">
          <div className="kiro-ear kiro-ear-left" />
          <div className="kiro-ear kiro-ear-right" />
          <div className="kiro-face">
            <div className="kiro-eyes">
              <i className="kiro-eye"><b /></i>
              <i className="kiro-eye"><b /></i>
            </div>
            <div className="kiro-cheek kiro-cheek-left" />
            <div className="kiro-cheek kiro-cheek-right" />
            <div className="kiro-mouth"><i /></div>
          </div>
        </div>
        <div className="kiro-neck" />
        <div className="kiro-body">
          <div className="kiro-core"><span>K</span></div>
          <div className="kiro-body-line" />
        </div>
        <div className="kiro-arm kiro-arm-left"><i /></div>
        <div className="kiro-arm kiro-arm-right"><i /></div>
        <div className="kiro-hip" />
        <div className="kiro-leg kiro-leg-left"><i /></div>
        <div className="kiro-leg kiro-leg-right"><i /></div>
        <div className="kiro-foot kiro-foot-left" />
        <div className="kiro-foot kiro-foot-right" />
        <div className="kiro-platform" />
      </div>
      <div className="kiro-companion-copy">
        <span className="kiro-live-dot" />
        <span>KIRO AI</span>
        <small>{speaking ? 'يتحدث الآن…' : 'مساعدك الذكي'}</small>
      </div>
      <div className="kiro-actions">
        <button type="button" onClick={speakGreeting} className="kiro-action kiro-action-primary">
          <span aria-hidden="true">◖</span> اسمع صوت كيرو
        </button>
        <button type="button" onClick={toggleCamera} className="kiro-action">
          {cameraOpen ? 'إغلاق الكاميرا' : 'تشغيل الكاميرا'}
        </button>
      </div>
      <div className={`kiro-camera ${cameraOpen ? 'is-open' : ''}`}>
        <video ref={videoRef} muted playsInline aria-label="معاينة الكاميرا" />
      </div>
      {cameraError && <p className="kiro-camera-error" role="status">{cameraError}</p>}
      <p className="kiro-caption">ذكاء يتفاعل معك، خطوة بخطوة.</p>
    </section>
  );
}
