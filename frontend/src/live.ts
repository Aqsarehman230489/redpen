import { createContext, useContext, useEffect, useRef } from "react";
import type { Quiz } from "./api";

export type LiveEvent = Record<string, any> & { type: string };
type Listener = (e: LiveEvent) => void;

const listeners = new Set<Listener>();
let socket: WebSocket | null = null;
let onStatus: ((up: boolean) => void) | null = null;

/** True while the live connection is up. Pages poll instead when it is not
    (some proxies, like a Colab link, may not pass WebSockets through). */
export const liveUp = () => socket?.readyState === WebSocket.OPEN;

/** One WebSocket for the whole app, reconnects by itself. */
export function connectLive(status: (up: boolean) => void) {
  onStatus = status;
  if (socket && socket.readyState <= WebSocket.OPEN) return;
  socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
  socket.onopen = () => onStatus?.(true);
  socket.onmessage = (m) => {
    const event = JSON.parse(m.data) as LiveEvent;
    listeners.forEach((l) => l(event));
  };
  socket.onclose = () => {
    onStatus?.(false);
    socket = null;
    setTimeout(() => onStatus && connectLive(onStatus), 1500);
  };
}

export function useLive(listener: Listener) {
  const ref = useRef(listener);
  ref.current = listener;
  useEffect(() => {
    const l: Listener = (e) => ref.current(e);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
}

export interface Shared {
  quizzes: Quiz[] | null;
  quiz: Quiz | null;
  /** a new quiz is being written, so no quiz is picked */
  fresh: boolean;
  quizzesError: string;
  reloadQuizzes: () => Promise<void>;
  setQuizId: (id: number | null) => void;
  go: (page: string) => void;
}
export const SharedContext = createContext<Shared>(null!);
export const useShared = () => useContext(SharedContext);

/** The quiz list and the quiz picked in the top bar, shared by every page. */
export function useQuizzes() {
  const { quizzes, quiz, quizzesError, reloadQuizzes } = useShared();
  return { data: quizzes, quiz, error: quizzesError, loading: quizzes === null && !quizzesError, reload: reloadQuizzes };
}
