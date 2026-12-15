import { useSyncExternalStore } from "react";
import { Howl } from "howler";
import backgroundMusicUrl from "../../public/bg.mp3";
import introMusicUrl from "../../public/intro.mp3";

type Track = "intro" | "mission";

let active: { track: Track; sound: Howl } | undefined;
let muted = false;
let unavailable = false;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function setUnavailable(value: boolean) {
  if (value === unavailable) return;
  unavailable = value;
  listeners.forEach((notify) => notify());
}

export const useMusicUnavailable = () => useSyncExternalStore(subscribe, () => unavailable);

function stopMusic() {
  const previous = active;
  active = undefined;
  previous?.sound.unload();
  setUnavailable(false);
}

// Start loading only on entry to the relevant screen. An old track's
// asynchronous error must never mute a newer track or interrupt play.
function playMusic(track: Track) {
  if (muted || (active?.track === track && !unavailable)) return;
  stopMusic();
  const failed = () => {
    if (active?.sound === sound) setUnavailable(true);
  };
  const sound = new Howl({
    src: [track === "intro" ? introMusicUrl : backgroundMusicUrl],
    loop: true,
    volume: track === "intro" ? 0.42 : 0.32,
    autoplay: true,
    onloaderror: failed,
    onplayerror: failed
  });
  active = { track, sound };
}

export const playIntroMusic = () => playMusic("intro");
export const playBackgroundMusic = () => playMusic("mission");

export const stopIntroMusic = () => {
  if (active?.track === "intro") stopMusic();
};

export const stopBackgroundMusic = () => {
  if (active?.track === "mission") stopMusic();
};

export const setBackgroundMusicMuted = (nextMuted: boolean) => {
  muted = nextMuted;
  active?.sound.mute(muted);
};

export const isBackgroundMusicMuted = () => muted;
