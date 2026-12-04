import { memo, useEffect, useMemo, useRef } from "react";
import { Session, words } from "./types";
const WordGroup = memo(function WordGroup({
  tokens,
  start,
  active,
}: {
  tokens: string[];
  start: number;
  active: number;
}) {
  return (
    <>
      {tokens.map((w, i) => (
        <span
          key={i}
          data-word={start + i}
          className={i === active ? "current-word" : ""}
        >
          {w}{" "}
        </span>
      ))}
    </>
  );
});
export default function Prompter({
  session,
  small = false,
  independent = false,
  fontSizeOverride,
}: {
  session: Session;
  small?: boolean;
  independent?: boolean;
  fontSizeOverride?: number;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const target = useRef(0),
    y = useRef(0);
  const mode = useRef(session.reading.state);
  mode.current = session.reading.state;
  const tp2 = session.settings.prompterStyle === "tp2";
  const tokens = useMemo(() => words(session.script), [session.script]);
  const promptBlocks = useMemo(() => {
    let start = 0;
    return (session.script?.blocks ?? []).map((block, index) => {
      const blockTokens = block.text.match(/\S+/g) || [];
      const item = { block, index, tokens: blockTokens, start };
      start += blockTokens.length;
      return item;
    });
  }, [session.script]);
  const fontSize = fontSizeOverride ?? (small
    ? Math.max(24, session.settings.fontSize * 0.55)
    : session.settings.fontSize);
  const groups = useMemo(
    () =>
      Array.from({ length: Math.ceil(tokens.length / 80) }, (_, i) =>
        tokens.slice(i * 80, (i + 1) * 80),
      ),
    [tokens],
  );
  useEffect(() => {
    if (independent) return;
    y.current = 0;
  }, [session.script?.id, independent]);
  useEffect(() => {
    if (independent) return;
    const el = viewport.current;
    if (!el) return;
    const measure = () => {
      const word = el.querySelector<HTMLElement>(
        `[data-word="${session.reading.position}"]`,
      );
      if (word)
        target.current =
          word.offsetTop - (el.clientHeight * session.settings.guide) / 100;
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(el);
    return () => resize.disconnect();
  }, [
    session.reading.position,
    session.settings.fontSize,
    session.settings.guide,
    session.settings.prompterStyle,
    independent,
    tokens,
  ]);
  useEffect(() => {
    if (independent) return;
    let frame: number,
      last = performance.now();
    const animate = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      if (mode.current === "READING" || mode.current === "MANUAL")
        y.current += (target.current - y.current) * (1 - Math.exp(-dt * 7));
      if (viewport.current) viewport.current.scrollTop = Math.max(0, y.current);
      frame = requestAnimationFrame(animate);
    };
    frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
  }, [independent]);
  useEffect(() => {
    if (!independent) return;
    const frame = requestAnimationFrame(() => {
      const el = viewport.current;
      const word = el?.querySelector<HTMLElement>(
        `[data-word="${session.reading.position}"]`,
      );
      if (el && word) {
        el.scrollTop = Math.max(
          0,
          word.offsetTop - (el.clientHeight * session.settings.guide) / 100,
        );
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [independent, session.script?.id]);
  useEffect(() => {
    if (independent) return;
    // A saved edit can move the current block even while paused or silent.
    y.current = target.current;
    if (viewport.current) viewport.current.scrollTop = Math.max(0, y.current);
  }, [tokens, tp2, independent]);
  return (
    <div className={`prompter-wrap ${small ? "small" : ""} ${tp2 ? "prompter-tp2" : ""} ${independent ? "prompter-independent" : ""}`} style={{
      transform: small ? undefined : `rotate(${session.settings.upsideDown ? 180 : 0}deg) scaleX(${session.settings.mirror ? -1 : 1})`,
    }}>
      <div
        className="reading-line"
        style={{ top: `${session.settings.guide}%`, fontSize }}
      >
        <span>▶</span>
      </div>
      <div
        className="prompter-viewport"
        ref={viewport}
        style={{ fontSize }}
      >
        <div
          className="prompter-copy"
          style={{ paddingTop: tp2 ? "0" : small ? "100px" : "35vh" }}
        >
          {tp2 ? (
            promptBlocks.length ? promptBlocks.map(({ block, index, tokens: blockTokens, start }) => {
              const kind = block.kind.trim();
              const normalizedKind = kind
                .normalize("NFD")
                .replace(/[\u0300-\u036f]/g, "")
                .toLocaleLowerCase("pt-BR")
                .replace(/[^a-z0-9]/g, "");
              const coveredNote = normalizedKind.startsWith("notacoberta");
              const showKind = Boolean(kind) &&
                kind.toLocaleLowerCase("pt-BR") !== block.title.trim().toLocaleLowerCase("pt-BR");
              return (
                <section className="tp2-block" key={block.id}>
                  <div className="tp2-retranca">
                    [{String(index + 1).padStart(2, "0")}] {block.title}
                    {showKind && ` / ${kind}`}
                  </div>
                  <div className={coveredNote ? "tp2-block-text tp2-covered-note" : "tp2-block-text"}>
                    <WordGroup
                      tokens={blockTokens}
                      start={start}
                      active={
                        session.reading.position >= start &&
                        session.reading.position < start + blockTokens.length
                          ? session.reading.position - start
                          : -1
                      }
                    />
                  </div>
                </section>
              );
            }) : <span>Carregue um roteiro no painel do operador.</span>
          ) : tokens.length ? (
            groups.map((group, i) => (
              <WordGroup
                key={i}
                tokens={group}
                start={i * 80}
                active={
                  session.reading.position >= i * 80 &&
                  session.reading.position < (i + 1) * 80
                    ? session.reading.position - i * 80
                    : -1
                }
              />
            ))
          ) : (
            <span>Carregue um roteiro no painel do operador.</span>
          )}
        </div>
      </div>
    </div>
  );
}
