import { useCallback, useEffect, useRef, useState } from 'react';
import './KiroCompanion.css';

type HandLandmark = { x: number; y: number; z: number };
type HandsResults = { multiHandLandmarks?: HandLandmark[][] };
type HandsInstance = {
  setOptions(options: Record<string, unknown>): void;
  onResults(callback: (results: HandsResults) => void): void;
  send(input: { image: HTMLVideoElement }): Promise<void>;
  close(): void;
};
type HandsConstructor = new (options: { locateFile: (file: string) => string }) => HandsInstance;

declare global {
  interface Window {
    Hands?: HandsConstructor;
  }
}

const greeting = 'أهلاً! أنا كيرو. اسألني أي سؤال، وأنا هنا لمساعدتك.';
const MEDIAPIPE_VERSION = '0.4.1675469240';
const scriptUrl = `https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/hands.js`;

function loadHandsLibrary(): Promise<void> {
  if (window.Hands) return Promise.resolve();
  const existing = document.querySelector<HTMLScriptElement>('script[data-kiro-hands]');
  if (existing) {
    return new Promise((resolve, reject) => {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('تعذر تحميل مكتبة الرؤية')), { once: true });
    });
  }
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = scriptUrl;
    script.async = true;
    script.dataset.kiroHands = 'true';
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('تعذر تحميل مكتبة الرؤية'));
    document.head.appendChild(script);
  });
}

function isOpenPalm(landmarks: HandLandmark[]): boolean {
  // MediaPipe landmark IDs: fingertips 8/12/16/20; PIP joints 6/10/14/18.
  const pairs: Array<[number, number]> = [[8, 6], [12, 10], [16, 14], [20, 18]];
  return pairs.every(([tip, joint]) => landmarks[tip].y < landmarks[joint].y - 0.035);
}

export default function KiroCompanion() {
  const [speaking, setSpeaking] = useState(false);
  const [cameraStatus, setCameraStatus] = useState('جاري تشغيل الكاميرا والتعرف على حركات اليد…');
  const [cameraError, setCameraError] = useState('');
  const [handDetected, setHandDetected] = useState(false);
  const [gestureLabel, setGestureLabel] = useState('في انتظار ظهور اليد أمام الكاميرا');
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const handsRef = useRef<HandsInstance | null>(null);
  const frameRef = useRef<number | null>(null);
  const mountedRef = useRef(false);
  const openPalmSinceRef = useRef<number | null>(null);
  const lastGreetingRef = useRef(0);
  const openPalmSpokenRef = useRef(false);

  const stopCamera = useCallback(() => {
    if (frameRef.current != null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    handsRef.current?.close();
    handsRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  const speak = useCallback((message: string) => {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(message);
    utterance.lang = 'ar-EG';
    utterance.rate = 0.96;
    utterance.onstart = () => setSpeaking(true);
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    window.speechSynthesis.speak(utterance);
  }, []);

  const speakGreeting = useCallback(() => speak(greeting), [speak]);

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;

    const startVision = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('الكاميرا تحتاج إلى متصفح حديث واتصال HTTPS.');
      }
      // The browser asks for camera permission on the first visit.
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      if (cancelled || !mountedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) throw new Error('تعذر تجهيز عرض الكاميرا.');
      video.srcObject = stream;
      await video.play();
      await loadHandsLibrary();
      if (cancelled || !mountedRef.current || !window.Hands) return;

      const hands = new window.Hands({
        locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/${file}`,
      });
      hands.setOptions({
        maxNumHands: 1,
        modelComplexity: 1,
        minDetectionConfidence: 0.65,
        minTrackingConfidence: 0.6,
      });
      hands.onResults((results) => {
        const landmarks = results.multiHandLandmarks?.[0];
        if (!landmarks) {
          setHandDetected(false);
          setGestureLabel('في انتظار ظهور اليد أمام الكاميرا');
          openPalmSinceRef.current = null;
          openPalmSpokenRef.current = false;
          return;
        }
        setHandDetected(true);
        if (isOpenPalm(landmarks)) {
          setGestureLabel('تم التعرف على كف مفتوح');
          if (openPalmSinceRef.current == null) openPalmSinceRef.current = Date.now();
          const heldFor = Date.now() - openPalmSinceRef.current;
          if (heldFor > 1100 && !openPalmSpokenRef.current && Date.now() - lastGreetingRef.current > 5000) {
            openPalmSpokenRef.current = true;
            lastGreetingRef.current = Date.now();
            speak('إزيك؟ أنا كيرو، شايف إشارة إيدك.');
          }
        } else {
          setGestureLabel('اليد ظاهرة — جاري تحليل الحركة');
          openPalmSinceRef.current = null;
          openPalmSpokenRef.current = false;
        }
      });
      handsRef.current = hands;
      setCameraStatus('الكاميرا تعمل — كيرو يراقب حركات اليد تلقائيًا');
      const detectFrame = async () => {
        if (cancelled || !mountedRef.current || !videoRef.current || !handsRef.current) return;
        if (videoRef.current.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
          try {
            await handsRef.current.send({ image: videoRef.current });
          } catch {
            // Ignore an occasional dropped frame; the next frame retries.
          }
        }
        if (!cancelled && mountedRef.current) frameRef.current = requestAnimationFrame(detectFrame);
      };
      frameRef.current = requestAnimationFrame(detectFrame);
    };

    startVision().catch((error: unknown) => {
      if (!cancelled && mountedRef.current) {
        setCameraError(error instanceof Error ? error.message : 'حدث خطأ أثناء تشغيل الكاميرا.');
        setCameraStatus('التعرف على اليد غير متاح');
      }
    });

    return () => {
      cancelled = true;
      mountedRef.current = false;
      stopCamera();
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    };
  }, [speak, stopCamera]);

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
            <div className="kiro-eyes"><i className="kiro-eye"><b /></i><i className="kiro-eye"><b /></i></div>
            <div className="kiro-cheek kiro-cheek-left" />
            <div className="kiro-cheek kiro-cheek-right" />
            <div className="kiro-mouth"><i /></div>
          </div>
        </div>
        <div className="kiro-neck" />
        <div className="kiro-body"><div className="kiro-core"><span>K</span></div><div className="kiro-body-line" /></div>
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
      <div className="kiro-vision-status" role="status">
        <span className={handDetected ? 'kiro-status-dot active' : 'kiro-status-dot'} />
        <span>{cameraStatus}</span>
        <small>{gestureLabel}</small>
      </div>
      <div className="kiro-actions">
        <button type="button" onClick={speakGreeting} className="kiro-action kiro-action-primary">
          <span aria-hidden="true">◖</span> اسمع صوت كيرو
        </button>
      </div>
      <div className="kiro-camera is-open">
        <video ref={videoRef} muted playsInline autoPlay aria-label="معاينة الكاميرا وتحليل حركة اليد" />
      </div>
      {cameraError && <p className="kiro-camera-error" role="alert">{cameraError} اسمح للمتصفح باستخدام الكاميرا ثم أعد تحميل الصفحة.</p>}
      <p className="kiro-caption">ذكاء يتفاعل معك، خطوة بخطوة.</p>
    </section>
  );
}
