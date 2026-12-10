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
type SpeechResultEvent = { results: ArrayLike<ArrayLike<{ transcript: string }>>; resultIndex: number };
type SpeechRecognitionInstance = {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onerror: (() => void) | null; onend: (() => void) | null;
  start(): void; stop(): void;
};
type LearnedGesture = { id: string; label: string; vector: number[] };

declare global {
  interface Window {
    Hands?: HandsConstructor;
    SpeechRecognition?: new () => SpeechRecognitionInstance;
    webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
  }
}

const greeting = 'أهلاً! أنا كيرو. اسألني أي سؤال، وأنا هنا لمساعدتك.';
const scriptUrl = 'https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/hands.js';
const STORAGE_KEY = 'kiro-ai-learned-gestures-v1';

let handsLibraryPromise: Promise<void> | null = null;

function loadHandsLibrary(): Promise<void> {
  if (window.Hands) return Promise.resolve();
  if (handsLibraryPromise) return handsLibraryPromise;

  handsLibraryPromise = new Promise((resolve, reject) => {
    let script = document.querySelector<HTMLScriptElement>('script[data-kiro-hands]');
    const isExistingScript = script !== null;
    if (!script) {
      script = document.createElement('script');
      script.src = scriptUrl;
      script.async = true;
      script.dataset.kiroHands = 'true';
    }

    const element = script;
    let settled = false;
    const cleanup = () => {
      element.removeEventListener('load', loaded);
      element.removeEventListener('error', failed);
    };
    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      handsLibraryPromise = null;
      reject(new Error(message));
    };
    const loaded = () => {
      element.dataset.kiroLoaded = 'true';
      if (window.Hands) {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      } else {
        fail('تم تحميل ملف الرؤية لكن مكتبة التعرف على اليد لم تتهيأ.');
      }
    };
    const failed = () => fail('تعذر تحميل مكتبة الرؤية. تحقق من اتصال الإنترنت ثم أعد المحاولة.');

    element.addEventListener('load', loaded, { once: true });
    element.addEventListener('error', failed, { once: true });

    if (window.Hands) {
      loaded();
    } else if (isExistingScript && element.dataset.kiroLoaded === 'true') {
      fail('ملف الرؤية موجود لكن المكتبة غير متاحة. أعد تحميل الصفحة.');
    } else {
      if (!isExistingScript) document.head.appendChild(element);
    }
  });

  return handsLibraryPromise;
}

function normalizeText(value: string): string {
  return value.toLowerCase().replace(/[ً-ٟـ]/g, '').replace(/[؟?!.,،]/g, ' ').replace(/\s+/g, ' ').trim();
}
function makeVector(points: HandLandmark[]): number[] {
  const wrist = points[0];
  const scale = Math.max(0.0001, Math.hypot(points[9].x - wrist.x, points[9].y - wrist.y));
  return points.flatMap((point) => [(point.x - wrist.x) / scale, (point.y - wrist.y) / scale, (point.z - wrist.z) / scale]);
}
function distance(a: number[], b: number[]): number {
  if (a.length !== b.length) return Number.POSITIVE_INFINITY;
  return Math.sqrt(a.reduce((sum, value, index) => sum + (value - b[index]) ** 2, 0) / a.length);
}
function readGestures(): LearnedGesture[] {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value ? JSON.parse(value) as LearnedGesture[] : [];
  } catch { return []; }
}

export default function KiroCompanion() {
  const [speaking, setSpeaking] = useState(false);
  const [cameraStatus, setCameraStatus] = useState('جاري تشغيل الكاميرا…');
  const [cameraError, setCameraError] = useState('');
  const [handDetected, setHandDetected] = useState(false);
  const [gestureLabel, setGestureLabel] = useState('قل «احفظ الحركة دي» لتعليم كيرو حركة جديدة');
  const [learnedGestures, setLearnedGestures] = useState<LearnedGesture[]>([]);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const handsRef = useRef<HandsInstance | null>(null);
  const frameRef = useRef<number | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const gesturesRef = useRef<LearnedGesture[]>([]);
  const captureNextRef = useRef(false);
  const captureSamplesRef = useRef<number[][]>([]);
  const pendingVectorRef = useRef<number[] | null>(null);
  const waitingLabelRef = useRef(false);
  const lastMatchRef = useRef('');
  const lastSpokenAtRef = useRef(0);
  const mountedRef = useRef(false);

  const stopCamera = useCallback(() => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    try { handsRef.current?.close(); } catch { /* already closed */ }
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

  useEffect(() => {
    const initial = readGestures();
    gesturesRef.current = initial;
    setLearnedGestures(initial);
    mountedRef.current = true;
    let cancelled = false;

    const saveGesture = (label: string, vector: number[]) => {
      const item: LearnedGesture = { id: String(Date.now()) + '-' + Math.random().toString(36).slice(2, 7), label, vector };
      const next = [...gesturesRef.current, item];
      gesturesRef.current = next;
      setLearnedGestures(next);
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch {
        setGestureLabel('المتصفح لم يسمح بحفظ الحركة محليًا.');
      }
      pendingVectorRef.current = null;
      waitingLabelRef.current = false;
      setGestureLabel('اتحفظت الحركة باسم: ' + label);
      speak('حفظت الحركة. معناها ' + label);
    };

    const startRecognition = () => {
      const Constructor = window.SpeechRecognition ?? window.webkitSpeechRecognition;
      if (!Constructor) {
        setCameraStatus('الكاميرا تعمل؛ المتصفح لا يدعم التعرف الصوتي المستمر');
        return;
      }
      const recognition = new Constructor();
      recognition.lang = 'ar-EG';
      recognition.continuous = true;
      recognition.interimResults = false;
      recognition.onresult = (event) => {
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const phrase = normalizeText(event.results[i][0].transcript);
          if (phrase.includes('احفظ الحركة دي') || phrase.includes('احفظ الحركه دي') || phrase.includes('علم كيرو الحركة دي')) {
            captureNextRef.current = true;
            captureSamplesRef.current = [];
            pendingVectorRef.current = null;
            waitingLabelRef.current = false;
            setGestureLabel('ثبّت إيدك للحظة أمام الكاميرا…');
            speak('تمام، وريني الحركة وثبّت إيدك للحظة.');
            continue;
          }
          if (waitingLabelRef.current && pendingVectorRef.current) {
            const marker = Math.max(phrase.lastIndexOf('معناها'), phrase.lastIndexOf('اسمها'));
            if (marker >= 0) {
              const word = phrase.slice(marker + (phrase.slice(marker).startsWith('اسمها') ? 5 : 6)).trim();
              if (word.length > 1) saveGesture(word, pendingVectorRef.current);
            }
          }
        }
      };
      recognition.onerror = () => setCameraStatus('الكاميرا تعمل؛ تحقق من إذن الميكروفون');
      recognition.onend = () => {
        if (mountedRef.current && !cancelled) {
          try { recognition.start(); } catch { /* browser is restarting */ }
        }
      };
      recognitionRef.current = recognition;
      try { recognition.start(); } catch { /* permission prompt may still be open */ }
    };

    const startVision = async () => {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('الكاميرا تحتاج إلى متصفح حديث واتصال HTTPS.');
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false,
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
        locateFile: (file) => 'https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/' + file,
      });
      hands.setOptions({ maxNumHands: 1, modelComplexity: 1, minDetectionConfidence: 0.65, minTrackingConfidence: 0.6 });
      hands.onResults((results) => {
        const points = results.multiHandLandmarks?.[0];
        if (!points) {
          setHandDetected(false);
          if (!captureNextRef.current && !waitingLabelRef.current) setGestureLabel('في انتظار ظهور اليد أمام الكاميرا');
          lastMatchRef.current = '';
          return;
        }
        setHandDetected(true);
        const vector = makeVector(points);
        if (captureNextRef.current) {
          captureSamplesRef.current.push(vector);
          if (captureSamplesRef.current.length < 8) {
            setGestureLabel('ثبّت الحركة… عينة ' + captureSamplesRef.current.length + ' من 8');
            return;
          }
          captureNextRef.current = false;
          const samples = captureSamplesRef.current;
          pendingVectorRef.current = vector.map((_, index) => samples.reduce((sum, sample) => sum + sample[index], 0) / samples.length);
          captureSamplesRef.current = [];
          waitingLabelRef.current = true;
          setGestureLabel('تم التقاط الحركة. قل: «دي معناها…» ثم اسم الأمر.');
          speak('اتسجلت الحركة. قل لي معناها الآن.');
          return;
        }
        if (waitingLabelRef.current || gesturesRef.current.length === 0) return;
        let best: { item: LearnedGesture; score: number } | undefined;
        for (const item of gesturesRef.current) {
          const score = distance(vector, item.vector);
          if (!best || score < best.score) best = { item, score };
        }
        if (best && best.score < 0.13) {
          setGestureLabel('تعرفت على الحركة: ' + best.item.label);
          if (lastMatchRef.current !== best.item.id || Date.now() - lastSpokenAtRef.current > 4000) {
            lastMatchRef.current = best.item.id;
            lastSpokenAtRef.current = Date.now();
            speak('تعرفت على حركة ' + best.item.label);
          }
        } else {
          lastMatchRef.current = '';
          setGestureLabel('اليد ظاهرة — أقارنها بالحركات التي علّمتها');
        }
      });
      handsRef.current = hands;
      setCameraStatus('الكاميرا تعمل — كيرو جاهز لتعلّم الحركات');
      startRecognition();
      const detect = async () => {
        if (cancelled || !mountedRef.current || !videoRef.current || !handsRef.current) return;
        if (videoRef.current.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
          try { await handsRef.current.send({ image: videoRef.current }); } catch { /* retry next frame */ }
        }
        if (!cancelled && mountedRef.current) frameRef.current = requestAnimationFrame(detect);
      };
      frameRef.current = requestAnimationFrame(detect);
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
      recognitionRef.current?.stop();
      recognitionRef.current = null;
      stopCamera();
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    };
  }, [speak, stopCamera]);

  const deleteGesture = (id: string) => {
    const next = gesturesRef.current.filter((item) => item.id !== id);
    gesturesRef.current = next;
    setLearnedGestures(next);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* storage unavailable */ }
  };

  return (
    <section className="kiro-companion" aria-label="KIRO AI assistant">
      <div className="kiro-orbit kiro-orbit-one" />
      <div className="kiro-orbit kiro-orbit-two" />
      <div className={'kiro-robot ' + (speaking ? 'is-speaking' : '')} aria-hidden="true">
        <div className="kiro-aura" /><div className="kiro-antenna"><i /></div>
        <div className="kiro-head">
          <div className="kiro-ear kiro-ear-left" /><div className="kiro-ear kiro-ear-right" />
          <div className="kiro-face">
            <div className="kiro-eyes"><i className="kiro-eye"><b /></i><i className="kiro-eye"><b /></i></div>
            <div className="kiro-cheek kiro-cheek-left" /><div className="kiro-cheek kiro-cheek-right" />
            <div className="kiro-mouth"><i /></div>
          </div>
        </div>
        <div className="kiro-neck" />
        <div className="kiro-body"><div className="kiro-core"><span>K</span></div><div className="kiro-body-line" /></div>
        <div className="kiro-arm kiro-arm-left"><i /></div><div className="kiro-arm kiro-arm-right"><i /></div>
        <div className="kiro-hip" /><div className="kiro-leg kiro-leg-left"><i /></div><div className="kiro-leg kiro-leg-right"><i /></div>
        <div className="kiro-foot kiro-foot-left" /><div className="kiro-foot kiro-foot-right" /><div className="kiro-platform" />
      </div>
      <div className="kiro-companion-copy"><span className="kiro-live-dot" /><span>KIRO AI</span><small>{speaking ? 'يتحدث الآن…' : 'مساعدك الذكي'}</small></div>
      <div className="kiro-vision-status" role="status">
        <span className={handDetected ? 'kiro-status-dot active' : 'kiro-status-dot'} />
        <span>{cameraStatus}</span><small>{gestureLabel}</small>
      </div>
      <div className="kiro-actions">
        <button type="button" onClick={() => speak(greeting)} className="kiro-action kiro-action-primary">اسمع صوت كيرو</button>
      </div>
      <div className="kiro-camera is-open"><video ref={videoRef} muted playsInline autoPlay aria-label="معاينة الكاميرا وتحليل حركة اليد" /></div>
      {learnedGestures.length > 0 && (
        <div className="kiro-learned-gestures" aria-label="الحركات المحفوظة">
          <strong>الحركات المحفوظة ({learnedGestures.length})</strong>
          {learnedGestures.map((item) => (
            <div className="kiro-learned-gesture" key={item.id}>
              <span>{item.label}</span>
              <button type="button" onClick={() => deleteGesture(item.id)}>حذف</button>
            </div>
          ))}
        </div>
      )}
      {cameraError && <p className="kiro-camera-error" role="alert">{cameraError} اسمح للمتصفح باستخدام الكاميرا ثم أعد تحميل الصفحة.</p>}
      <p className="kiro-caption">قل «احفظ الحركة دي»، نفّذها، ثم قل «دي معناها…» وحدد معناها.</p>
    </section>
  );
}
