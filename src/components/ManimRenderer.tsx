"use client";

import { useRef, useState } from "react";
import { AlertTriangle, Download, Volume2, VolumeX } from "lucide-react";

const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2] as const;

export default function ManimRenderer({ videoUrl }: { videoUrl: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  const [muted, setMuted] = useState(true);
  const [rate, setRate] = useState<number>(1);

  const videoKey =
    videoUrl.length <= 160 ? videoUrl : `${videoUrl.slice(0, 64)}-${videoUrl.length}`;

  const handleRateChange = (nextRate: number) => {
    setRate(nextRate);
    if (videoRef.current) {
      videoRef.current.playbackRate = nextRate;
    }
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    if (videoRef.current) {
      videoRef.current.muted = next;
    }
  };

  if (failed) {
    return (
      <div className="w-full h-full min-h-[400px] rounded-[24px] border border-rose-200 bg-rose-50/70 flex flex-col items-center justify-center p-6 text-center gap-2">
        <AlertTriangle className="w-8 h-8 text-rose-500" />
        <p className="text-sm font-semibold text-rose-800">Could not play Manim animation</p>
        <p className="text-xs text-rose-600 max-w-sm">
          The video stream may have expired or failed to decode. Try generating it again.
        </p>
      </div>
    );
  }

  return (
    <div className="w-full h-full min-h-[400px] flex flex-col gap-2">
      <div className="w-full flex-1 min-h-[360px] rounded-[24px] overflow-hidden shadow-sm border border-slate-200 bg-black flex items-center justify-center">
        <video
          key={videoKey}
          ref={videoRef}
          src={videoUrl}
          autoPlay
          muted={muted}
          controls
          loop
          playsInline
          onLoadedMetadata={() => {
            if (videoRef.current) videoRef.current.playbackRate = rate;
          }}
          onError={() => setFailed(true)}
          className="w-full h-full object-contain"
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 px-2 text-xs text-slate-600">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={toggleMute}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 transition-colors cursor-pointer"
            aria-label={muted ? "Unmute animation" : "Mute animation"}
          >
            {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            {muted ? "Muted" : "Sound"}
          </button>
          <div className="inline-flex items-center gap-0.5 rounded-lg border border-slate-200 bg-white p-0.5">
            {PLAYBACK_RATES.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => handleRateChange(r)}
                className={`px-2 py-0.5 rounded-md font-semibold transition-colors cursor-pointer ${
                  rate === r
                    ? "bg-slate-900 text-white"
                    : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                {r}×
              </button>
            ))}
          </div>
        </div>
        <a
          href={videoUrl}
          download="synap-manim-animation.mp4"
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 bg-white font-semibold text-indigo-600 hover:bg-indigo-50 transition-colors"
        >
          <Download className="w-3.5 h-3.5" /> Download MP4
        </a>
      </div>
    </div>
  );
}
