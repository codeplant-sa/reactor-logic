import React, { useRef, useState } from "react";
import { Play } from "lucide-react";

const INTRO_MESSAGE_VIDEO_URL = "/intro-sm.m4v";
const INTRO_MESSAGE_POSTER_URL = "/intro-poster.jpg";

interface MissionBriefingProps {
  compact?: boolean;
}

export default function MissionBriefing({ compact = false }: MissionBriefingProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [messagePlaying, setMessagePlaying] = useState(false);

  const playMessage = () => {
    setMessagePlaying(true);
    void videoRef.current?.play();
  };

  const toggleMessage = () => {
    const video = videoRef.current;
    if (!video) return;

    if (video.paused) {
      setMessagePlaying(true);
      void video.play();
    } else {
      video.pause();
      setMessagePlaying(false);
    }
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
          src={INTRO_MESSAGE_VIDEO_URL}
          poster={INTRO_MESSAGE_POSTER_URL}
          preload="metadata"
          playsInline
          onClick={toggleMessage}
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
            aria-label="Play last recorded reactor message"
          >
            <span>
              <Play size={22} fill="currentColor" aria-hidden />
            </span>
          </button>
        ) : null}
      </div>
    </section>
  );
}
