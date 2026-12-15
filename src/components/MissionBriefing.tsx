import { useRef, useState } from "react";
import { Play } from "lucide-react";
import introMessageUrl from "../../public/intro-sm.m4v";
import introPosterUrl from "../../public/intro-poster.jpg";
import { playIntroMusic, useMusicUnavailable } from "../game/audio";

interface MissionBriefingProps {
  compact?: boolean;
}

export default function MissionBriefing({ compact = false }: MissionBriefingProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [messagePlaying, setMessagePlaying] = useState(false);
  const [messageFailed, setMessageFailed] = useState(false);
  const musicUnavailable = useMusicUnavailable();

  const playMessage = () => {
    const video = videoRef.current;
    if (!video) return;
    if (messageFailed) video.load();
    setMessageFailed(false);
    void video.play().catch(() => {
      setMessageFailed(true);
      setMessagePlaying(false);
    });
  };

  if (compact) {
    return (
      <section className="briefing compact">
        <div className="panel-heading">
          <span>Kuroshio Coastal Research Reactor</span>
          <small>Emergency containment mode</small>
        </div>
        <p>
          This simulation is inspired by the reactor emergency at Fukushima, where
          radiation and structural damage made direct human access impossible.
          Remote robots must navigate service corridors, locate radioactive leaks,
          stabilize damaged systems, and prevent the crisis from spreading.
        </p>
      </section>
    );
  }

  return (
    <section className="briefing transmission-briefing">
      <div className="panel-heading">
        <span>Final Message</span>
        <small>Reactor SOS</small>
      </div>
      <div className="reactor-message-video">
        <video
          ref={videoRef}
          src={introMessageUrl}
          poster={introPosterUrl}
          preload="metadata"
          playsInline
          controls={messagePlaying}
          onPlay={() => setMessagePlaying(true)}
          onPause={() => setMessagePlaying(false)}
          onEnded={() => setMessagePlaying(false)}
          aria-label="Last recorded message from the reactor"
        />
        {!messagePlaying ? (
          <button
            type="button"
            className="reactor-message-play"
            onClick={playMessage}
            aria-label={messageFailed ? "Retry video" : "Play last recorded reactor message"}
          >
            <span>
              <Play size={22} fill="currentColor" aria-hidden />
            </span>
          </button>
        ) : null}
      </div>
      {messageFailed && <p role="status">Video unavailable. You can retry or choose a robot.</p>}
      {musicUnavailable && <button type="button" onClick={playIntroMusic}>Retry music</button>}
    </section>
  );
}
