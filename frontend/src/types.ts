export type Block = {
  id: string;
  title: string;
  text: string;
  duration: string;
  kind: string;
};
export type Script = {
  id: string;
  title: string;
  program: string;
  updated: string;
  status: "Pronto" | "Em edição";
  blocks: Block[];
};
export type Settings = {
  prompterStyle: "classic" | "tp2";
  fontSize: number;
  mirror: boolean;
  upsideDown: boolean;
  guide: number;
  speed: number;
  provider: "vosk" | "gemini" | "simulator";
  device: number | null;
  silenceMs: number;
};
export type Reading = {
  state: "MANUAL" | "READING" | "SEARCHING" | "SILENCE" | "IMPROVISING";
  position: number;
  confidence: number;
  latency_ms: number;
};
export type Session = {
  script: Script | null;
  settings: Settings;
  reading: Reading;
  audio: boolean;
  audioStarting: boolean;
  level: number;
  transcript: {
    text: string;
    final: boolean;
    confidence: number | null;
  } | null;
  error: string;
  playing: boolean;
};
export const defaults: Session = {
  script: null,
  settings: {
    prompterStyle: "classic",
    fontSize: 56,
    mirror: false,
    upsideDown: false,
    guide: 35,
    speed: 35,
    provider: "vosk",
    device: null,
    silenceMs: 650,
  },
  reading: { state: "MANUAL", position: 0, confidence: 0, latency_ms: 0 },
  audio: false,
  audioStarting: false,
  level: 0,
  transcript: null,
  error: "",
  playing: false,
};
export const words = (s: Script | null) =>
  s?.blocks.flatMap((b) => b.text.match(/\S+/g) || []) || [];
