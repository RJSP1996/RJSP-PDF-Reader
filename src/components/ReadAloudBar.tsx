import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play, Square, Volume2, X } from 'lucide-react';

interface ReadAloudBarProps {
  pageNumber: number;
  pageCount: number;
  pageText: string;
  defaultRate?: number;
  onAdvancePage: (nextPage: number) => void;
  onClose: () => void;
}

export const ReadAloudBar: React.FC<ReadAloudBarProps> = ({
  pageNumber,
  pageCount,
  pageText,
  defaultRate = 1.0,
  onAdvancePage,
  onClose,
}) => {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceUri, setVoiceUri] = useState('');
  const [rate, setRate] = useState(defaultRate);
  const [status, setStatus] = useState<'idle' | 'speaking' | 'paused'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const autoAdvanceRef = useRef(false);

  const supported = typeof window !== 'undefined' && 'speechSynthesis' in window;

  useEffect(() => {
    if (!supported) {
      setErrorMsg('Local speech synthesis is unavailable in this environment.');
      return;
    }
    const refreshVoices = () => {
      const list = window.speechSynthesis.getVoices();
      setVoices(list);
      if (!voiceUri && list.length > 0) {
        const preferred = list.find((v) => v.lang.toLowerCase().startsWith('en')) || list[0];
        setVoiceUri(preferred.voiceURI);
      }
    };
    refreshVoices();
    window.speechSynthesis.addEventListener('voiceschanged', refreshVoices);
    return () => {
      window.speechSynthesis.removeEventListener('voiceschanged', refreshVoices);
      window.speechSynthesis.cancel();
    };
  }, [supported]);

  const stopSpeech = () => {
    autoAdvanceRef.current = false;
    if (supported) window.speechSynthesis.cancel();
    setStatus('idle');
  };

  const speakCurrent = (text: string) => {
    if (!supported) return;
    const clean = text.trim();
    if (!clean) {
      setErrorMsg(`No selectable text found on page ${pageNumber}.`);
      setStatus('idle');
      return;
    }
    setErrorMsg(null);
    window.speechSynthesis.cancel();

    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.rate = rate;
    const selectedVoice = voices.find((v) => v.voiceURI === voiceUri);
    if (selectedVoice) utterance.voice = selectedVoice;

    utterance.onend = () => {
      if (autoAdvanceRef.current && pageNumber < pageCount) {
        onAdvancePage(pageNumber + 1);
      } else {
        autoAdvanceRef.current = false;
        setStatus('idle');
      }
    };
    utterance.onerror = () => {
      autoAdvanceRef.current = false;
      setStatus('idle');
    };

    autoAdvanceRef.current = true;
    setStatus('speaking');
    window.speechSynthesis.speak(utterance);
  };

  // Auto-continue reading when page advances while speaking
  useEffect(() => {
    if (status === 'speaking' && autoAdvanceRef.current && pageText.trim()) {
      speakCurrent(pageText);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageNumber]);

  const handlePlayPause = () => {
    if (!supported) return;
    if (status === 'speaking') {
      window.speechSynthesis.pause();
      setStatus('paused');
    } else if (status === 'paused') {
      window.speechSynthesis.resume();
      setStatus('speaking');
    } else {
      speakCurrent(pageText);
    }
  };

  return (
    <div
      data-testid="read-aloud-bar"
      className="no-print flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-100 px-3 py-1 text-xs dark:border-[#2d323d] dark:bg-[#191c22]"
    >
      <div className="flex items-center gap-2">
        <Volume2 className="h-3.5 w-3.5 text-[var(--accent-color)]" />
        <span className="font-semibold text-slate-700 dark:text-[#d5d9e0]">Read Aloud</span>
        <span className="font-mono-tabular text-[11px] text-slate-500 dark:text-[#8f96a3]">
          Page {pageNumber} / {pageCount}
        </span>
        {errorMsg && <span className="text-[11px] text-amber-500">{errorMsg}</span>}
      </div>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={!supported}
          onClick={handlePlayPause}
          aria-label={status === 'speaking' ? 'Pause reading' : 'Start reading'}
          className="inline-flex h-6 items-center gap-1 rounded bg-[var(--accent-color)] px-2.5 text-[11px] font-semibold text-white hover:brightness-110 disabled:opacity-40 cursor-pointer"
        >
          {status === 'speaking' ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
          {status === 'speaking' ? 'Pause' : status === 'paused' ? 'Resume' : 'Read'}
        </button>

        <button
          type="button"
          disabled={status === 'idle'}
          onClick={stopSpeech}
          aria-label="Stop reading"
          className="inline-flex h-6 w-6 items-center justify-center rounded border border-slate-300 text-slate-600 hover:bg-slate-200 disabled:opacity-35 dark:border-[#363c4a] dark:text-[#cbd0d8] dark:hover:bg-[#2a2f3a] cursor-pointer"
        >
          <Square className="h-3 w-3" />
        </button>

        <select
          value={String(rate)}
          onChange={(e) => setRate(Number(e.target.value))}
          aria-label="Reading speed"
          className="h-6 rounded border border-slate-300 bg-white px-1.5 font-mono-tabular text-[11px] dark:border-[#363c4a] dark:bg-[#14161b] dark:text-[#e5e7eb]"
        >
          <option value="0.75">0.75x</option>
          <option value="1">1.0x</option>
          <option value="1.25">1.25x</option>
          <option value="1.5">1.5x</option>
          <option value="2">2.0x</option>
        </select>

        {voices.length > 0 && (
          <select
            value={voiceUri}
            onChange={(e) => setVoiceUri(e.target.value)}
            aria-label="Local voice"
            className="hidden h-6 max-w-[160px] rounded border border-slate-300 bg-white px-1.5 text-[11px] sm:block dark:border-[#363c4a] dark:bg-[#14161b] dark:text-[#e5e7eb]"
          >
            {voices.map((v) => (
              <option key={v.voiceURI} value={v.voiceURI}>
                {v.name}
              </option>
            ))}
          </select>
        )}

        <button
          type="button"
          onClick={() => {
            stopSpeech();
            onClose();
          }}
          aria-label="Close Read Aloud"
          className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-500 hover:bg-slate-200 dark:text-[#9ca3af] dark:hover:bg-[#2a2f3a] cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
};
