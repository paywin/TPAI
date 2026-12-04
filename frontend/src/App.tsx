import { uid } from "./id";
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Block, Script, Settings, words } from "./types";
import { initial } from "./seed";
import { api, cacheGet, validateImport } from "./storage";
import { useSession } from "./session";
import Prompter from "./Prompter";
import GestureControl from "./GestureControl";
import "./App.css";

const stateNames = {
  MANUAL: "Manual",
  READING: "Acompanhando",
  SILENCE: "Silêncio",
  IMPROVISING: "Fora do roteiro",
  SEARCHING: "Buscando posição",
};
const newBlock = (): Block => ({
  id: uid(),
  title: "Novo bloco",
  text: "",
  duration: "00:30",
  kind: "roteiro",
});
export default function App() {
  const presenter = location.hash === "#presenter";
  const { state, connected, send, sessionId, speechAvailable } = useSession(presenter);
  const [scripts, setScripts] = useState<Script[]>([]);
  const [draft, setDraft] = useState<Script | null>(null);
  const [active, setActive] = useState(0);
  const [dragged, setDragged] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [page, setPage] = useState<"library" | "editor" | "studio">("library");
  const [splitMonitor, setSplitMonitor] = useState(false);
  const [operatorPaneWidth, setOperatorPaneWidth] = useState(320);
  const [operatorPaneHeight, setOperatorPaneHeight] = useState(() =>
    Math.max(280, Math.min(520, window.innerHeight * 0.8)),
  );
  const [operatorZoom, setOperatorZoom] = useState(100);
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState("");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [health, setHealth] = useState<{vosk_ready: boolean; gemini_configured: boolean} | null>(null);
  const [simulation, setSimulation] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const presenterOptions = useRef<HTMLDialogElement>(null);
  const monitorPreviews = useRef<HTMLDivElement>(null);
  const monitorResize = useRef<{ axis: "width" | "height"; start: number; size: number } | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const sendRef = useRef(send);
  sendRef.current = send;
  const position = state.reading.position,
    total = words(state.script).length;
  const currentKind = draft?.blocks[active]?.kind ?? "";
  const normalizedKind = currentKind.trim().toLocaleLowerCase("pt-BR");
  const kindChoice = normalizedKind === "nota coberta" || normalizedKind === "entrevista"
    ? normalizedKind
    : "custom";
  useEffect(() => {
    if (!splitMonitor) return;
    const width = monitorPreviews.current?.clientWidth ?? 0;
    if (width > 0) setOperatorPaneWidth(Math.max(220, Math.round((width - 10) / 2)));
  }, [splitMonitor]);
  useEffect(() => {
    if (!splitMonitor || !monitorPreviews.current) return;
    const previews = monitorPreviews.current;
    const constrainWidth = () => {
      const maxWidth = Math.max(220, previews.clientWidth - 230);
      setOperatorPaneWidth((width) => Math.min(width, maxWidth));
    };
    const observer = new ResizeObserver(constrainWidth);
    observer.observe(previews);
    constrainWidth();
    return () => observer.disconnect();
  }, [splitMonitor]);
  useEffect(() => {
    const constrainHeight = () => {
      const maxHeight = Math.max(280, Math.min(window.innerHeight * 0.8, 900));
      setOperatorPaneHeight((height) => Math.min(height, maxHeight));
    };
    window.addEventListener("resize", constrainHeight);
    return () => window.removeEventListener("resize", constrainHeight);
  }, []);
  useEffect(() => {
    if (presenter) return;
    let cancelled = false;
    const load = async () => {
      try {
        let loaded = await api<Script[]>("scripts");
        if (localStorage.getItem("pulso-server-migrated") !== "yes") {
          const cached = await cacheGet<Script[]>("scripts").catch(() => undefined);
          for (const script of cached ?? []) {
            if (!loaded.some(s => s.id === script.id)) {
              await api("scripts/" + script.id, "PUT", script);
              loaded.push(script);
            }
          }
          localStorage.setItem("pulso-server-migrated", "yes");
        }
        if (!loaded.length && localStorage.getItem("pulso-server-initialized") !== "yes") {
          let legacy: Script[] = [];
          try { legacy = validateImport(JSON.parse(localStorage.getItem("pulso-scripts-v1") || "[]")); } catch { /* Keep original data intact. */ }
          loaded = legacy.length ? legacy : initial;
          for (const script of loaded) await api("scripts/" + script.id, "PUT", script);
        }
        localStorage.setItem("pulso-server-initialized", "yes");
        if (!cancelled) setScripts(loaded);
      } catch (error) {
        if (!cancelled) setNotice(String(error));
      }
    };
    void load();
    window.addEventListener("focus", load);
    return () => { cancelled = true; window.removeEventListener("focus", load); };
  }, [presenter]);
  useEffect(() => {
    const check = () => api<{vosk_ready: boolean; gemini_configured: boolean}>("health").then(setHealth).catch(() => setHealth(null));
    void check(); const timer = setInterval(check, 5000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  useEffect(() => {
    if (presenter) return;
    let cursor = state.reading.position,
      last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now(),
        s = stateRef.current;
      if (s.playing && s.reading.state === "MANUAL") {
        if (Math.floor(cursor) !== s.reading.position) cursor = s.reading.position;
        cursor += (s.settings.speed / 60) * Math.min((now - last) / 1000, 0.3);
        const end = Math.max(0, words(s.script).length - 1);
        if (Math.floor(cursor) !== s.reading.position || cursor >= end)
          sendRef.current({
            type: "manual",
            position: Math.min(end, Math.floor(cursor)),
            playing: cursor < end,
          });
      } else cursor = s.reading.position;
      last = now;
    }, 100);
    return () => clearInterval(timer);
  }, [presenter, state.playing, state.script]);
  useEffect(() => {
    if (presenter) return;
    const key = (e: KeyboardEvent) => {
      if (presenterOptions.current?.open) return;
      if (
        (e.target as HTMLElement).matches("input,textarea,select") ||
        page !== "studio"
      )
        return;
      if (e.code === "Space") {
        e.preventDefault();
        sendRef.current({ type: "manual", playing: !stateRef.current.playing });
      }
      if (e.code === "Escape") sendRef.current({ type: "manual" });
      if (e.code === "ArrowDown" || e.code === "ArrowUp") {
        e.preventDefault();
        sendRef.current({
          type: "manual",
          position:
            stateRef.current.reading.position +
            (e.code === "ArrowDown" ? 5 : -5),
        });
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [page, presenter]);
  const changePage = (next: typeof page) => {
    if (dirty && !confirm("Descartar as alterações não salvas?")) return;
    setDirty(false);
    setPage(next);
  };
  const edit = (script: Script) => {
    if (dirty && !confirm("Descartar as alterações não salvas?")) return;
    setDraft(structuredClone(script));
    setActive(0);
    setDirty(false);
    setPage("editor");
  };
  const update = (patch: Partial<Script>) => {
    if (draft) {
      setDraft({ ...draft, ...patch });
      setDirty(true);
    }
  };
  const updateBlock = (patch: Partial<Block>) => {
    if (draft)
      update({
        blocks: draft.blocks.map((b, i) =>
          i === active ? { ...b, ...patch } : b,
        ),
      });
  };
  const moveBlock = (id: string, target: number) => {
    if (!draft || busy) return;
    const source = draft.blocks.findIndex(b => b.id === id);
    if (source < 0 || target < 0 || target >= draft.blocks.length) return;
    const selected = draft.blocks[active].id;
    const blocks = [...draft.blocks];
    blocks.splice(target, 0, blocks.splice(source, 1)[0]);
    update({blocks});
    setActive(blocks.findIndex(b => b.id === selected));
  };
  const persist = async (s: Script) => {
    const saved = { ...s, updated: new Date().toISOString() };
    await api("scripts/" + saved.id, "PUT", saved);
    setScripts(await api<Script[]>("scripts"));
    return saved;
  };
  const save = async (present = false) => {
    if (!draft) return;
    if (
      !draft.title.trim() ||
      draft.blocks.some((b) => !/^\d{1,3}:[0-5]\d$/.test(b.duration))
    ) {
      setNotice("Preencha o título e as durações no formato MM:SS.");
      return;
    }
    setBusy(true);
    try {
      const saved = await persist(draft);
      send({type: "saved", script: saved});
      setDraft(saved);
      setDirty(false);
      setNotice(
        connected
          ? "Roteiro salvo."
          : "Salvo no servidor local.",
      );
      if (present) {
        if (stateRef.current.script?.id !== saved.id) send({ type: "load", script: saved });
        setPage("studio");
      }
    } catch (e) {
      setNotice(String(e));
    } finally {
      setBusy(false);
    }
  };
  const prepare = (s: Script) => {
    send({ type: "load", script: s });
    setPage("studio");
  };
  const settings = (patch: Partial<Settings>) =>
    send({ type: "settings", settings: patch });
  const beginMonitorResize = (axis: "width" | "height", event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    monitorResize.current = {
      axis,
      start: axis === "width" ? event.clientX : event.clientY,
      size: axis === "width" ? operatorPaneWidth : operatorPaneHeight,
    };
  };
  const moveMonitorResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const resize = monitorResize.current;
    if (!resize) return;
    const pointer = resize.axis === "width" ? event.clientX : event.clientY;
    const nextSize = resize.size + pointer - resize.start;
    if (resize.axis === "width") {
      const maxWidth = Math.max(220, (monitorPreviews.current?.clientWidth ?? 1000) - 230);
      setOperatorPaneWidth(Math.max(220, Math.min(nextSize, maxWidth)));
    } else {
      const maxHeight = Math.max(280, Math.min(window.innerHeight * 0.8, 900));
      setOperatorPaneHeight(Math.max(280, Math.min(nextSize, maxHeight)));
    }
  };
  const endMonitorResize = () => { monitorResize.current = null; };
  const keyMonitorResize = (axis: "width" | "height", event: ReactKeyboardEvent<HTMLDivElement>) => {
    const delta = axis === "width"
      ? event.key === "ArrowLeft" ? -20 : event.key === "ArrowRight" ? 20 : 0
      : event.key === "ArrowUp" ? -20 : event.key === "ArrowDown" ? 20 : 0;
    if (!delta) return;
    event.preventDefault();
    if (axis === "width") {
      const maxWidth = Math.max(220, (monitorPreviews.current?.clientWidth ?? 1000) - 230);
      setOperatorPaneWidth((width) => Math.max(220, Math.min(width + delta, maxWidth)));
    } else {
      const maxHeight = Math.max(280, Math.min(window.innerHeight * 0.8, 900));
      setOperatorPaneHeight((height) => Math.max(280, Math.min(height + delta, maxHeight)));
    }
  };
  const exportScript = (s: Script) => {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(s, null, 2)], { type: "application/json" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = s.title.replace(/[^\p{L}\p{N} _-]/gu, "") + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const importFile = async (f?: File) => {
    if (!f) return;
    if (f.size > 5_000_000) {
      setNotice("O arquivo deve ter até 5 MB.");
      return;
    }
    try {
      const imported = validateImport(JSON.parse(await f.text()));
      for (const s of imported) await api("scripts/" + s.id, "PUT", s);
      setScripts(await api<Script[]>("scripts"));
      setNotice(`${imported.length} roteiro(s) importado(s).`);
    } catch (e) {
      setNotice(String(e));
    }
  };
  const openPresenter = () => {
    const url = new URL(location.href);
    url.hash = "presenter";
    url.searchParams.set("session", sessionId);
    if (!window.open(url.href, `pulso-presenter-${sessionId}`, "popup,width=1280,height=720"))
      setNotice("Permita pop-ups para abrir a tela do apresentador.");
  };
  const findMonitors = () => setNotice("Arraste a janela do apresentador até o segundo monitor. Dê duplo clique no texto para entrar em tela cheia.");
  if (presenter)
    return (
      <div
        className="presenter"
        onDoubleClick={() => {
          document.documentElement.requestFullscreen().catch(() => {});
        }}
      >
        <Prompter session={state} />
        {!connected && (
          <div className="presenter-status">
            Aguardando o painel do operador
          </div>
        )}
      </div>
    );
  return (
    <div className="app">
      <dialog ref={presenterOptions} className="presenter-options" aria-labelledby="presenter-options-title">
        <h2 id="presenter-options-title">Como abrir a tela do apresentador?</h2>
        <p>Escolha a orientação para o seu monitor ou espelho.</p>
        <div className="orientation-options">
          {[
            { label: "Normal", mirror: false, upsideDown: false },
            { label: "Espelhada", mirror: true, upsideDown: false },
            { label: "Normal de cabeça para baixo", mirror: false, upsideDown: true },
            { label: "Espelhada de cabeça para baixo", mirror: true, upsideDown: true },
          ].map(option => <button key={option.label} onClick={() => {
            settings({ mirror: option.mirror, upsideDown: option.upsideDown });
            presenterOptions.current?.close();
            openPresenter();
          }}>
            <span aria-hidden="true" className="orientation-preview" style={{ transform: `rotate(${option.upsideDown ? 180 : 0}deg) scaleX(${option.mirror ? -1 : 1})` }}>Pulso</span>
            <span>{option.label}</span>
          </button>)}
        </div>
        <button className="orientation-cancel" onClick={() => presenterOptions.current?.close()}>Cancelar</button>
      </dialog>
      <header className="topbar">
        <button className="brand" onClick={() => changePage("library")}>
          <span className="brand-mark">P</span> PULSO
        </button>
        <span className="edition">TELEPROMPTER / WEB</span>
        <div className="connection">
          <i className={connected ? "on" : ""} />
          {health ? "Backend conectado" : "Backend indisponível"}
        </div>
      </header>
      <div className="workspace">
        <nav className="rail">
          <span className="nav-label">OPERAÇÃO</span>
          <button
            className={page === "library" ? "active" : ""}
            onClick={() => changePage("library")}
          >
            <span>01</span> Roteiros <small>{scripts.length}</small>
          </button>
          <button
            className={page === "editor" ? "active" : ""}
            disabled={!draft}
            onClick={() => changePage("editor")}
          >
            <span>02</span> Editor
          </button>
          <button
            className={page === "studio" ? "active" : ""}
            disabled={!state.script}
            onClick={() => changePage("studio")}
          >
            <span>03</span> Apresentação
          </button>
          <div className="rail-bottom">
            <span className="brand-rule" />
            <p>O ritmo é de quem fala.</p>
            <small>
              Controle local
              <br />
              PULSO Web v0.3
            </small>
          </div>
        </nav>
        <main>
          {!window.isSecureContext && <div className="notice" role="alert">Este endereço HTTP não permite microfone. Neste computador, <a href={`http://localhost:${location.port || "8787"}/`}>abra por localhost</a>. Para acessar de outro dispositivo, configure HTTPS.</div>}

          {notice && (
            <div role="status" className="notice">
              {notice}
              <button aria-label="Fechar aviso" onClick={() => setNotice("")}>
                ×
              </button>
            </div>
          )}
          {page === "library" && (
            <>
              <div className="page-heading">
                <div>
                  <div className="kicker">BIBLIOTECA</div>
                  <h1>Roteiros</h1>
                  <p>Prepare o texto. Encontre o seu ritmo.</p>
                </div>
                <button
                  className="primary"
                  onClick={() => {
                    edit({
                      id: uid(),
                      title: "Novo roteiro",
                      program: "",
                      updated: "",
                      status: "Em edição",
                      blocks: [newBlock()],
                    });
                    setDirty(true);
                  }}
                >
                  + Novo roteiro
                </button>
              </div>
              <div className="library-tools">
                <input
                  aria-label="Buscar roteiros"
                  placeholder="Buscar por título ou programa…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                <button onClick={() => file.current?.click()}>
                  Importar JSON
                </button>
                <input
                  ref={file}
                  hidden
                  type="file"
                  accept=".json"
                  onChange={(e) => {
                    void importFile(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </div>
              <div className="script-table">
                <div className="table-head">
                  <span>ROTEIRO / PROGRAMA</span>
                  <span>BLOCOS</span>
                  <span>SITUAÇÃO</span>
                  <span>AÇÕES</span>
                </div>
                {scripts
                  .filter((s) =>
                    (s.title + " " + s.program)
                      .toLowerCase()
                      .includes(query.toLowerCase()),
                  )
                  .map((s, i) => (
                    <article className="script-row" key={s.id}>
                      <div className="script-name">
                        <span className="row-number">
                          {String(i + 1).padStart(2, "0")}
                        </span>
                        <div>
                          <button onClick={() => edit(s)}>{s.title}</button>
                          <p>{s.program || "Sem programa"}</p>
                        </div>
                      </div>
                      <span className="mono">
                        {String(s.blocks.length).padStart(2, "0")}
                      </span>
                      <span
                        className={
                          "status " + (s.status === "Pronto" ? "ready" : "")
                        }
                      >
                        {s.status}
                      </span>
                      <div className="row-actions">
                        <button onClick={() => edit(s)}>Editar</button>
                        <button
                          className="text-accent"
                          onClick={() => prepare(s)}
                        >
                          Preparar ↗
                        </button>
                        <button
                          aria-label={`Exportar ${s.title}`}
                          onClick={() => exportScript(s)}
                        >
                          ↓
                        </button>
                      </div>
                    </article>
                  ))}
              </div>
              {!scripts.length && (
                <div className="empty">
                  <h2>Sua biblioteca está vazia.</h2>
                  <p>Crie um roteiro ou importe um arquivo JSON.</p>
                </div>
              )}
              {!!scripts.length &&
                !scripts.some((s) =>
                  (s.title + " " + s.program)
                    .toLowerCase()
                    .includes(query.toLowerCase()),
                ) && <div className="empty">Nenhum roteiro encontrado.</div>}
              <div className="library-foot">
                <span>ARMAZENAMENTO LOCAL</span>
                <p>
                  Roteiros no servidor local. Exportação em JSON para transporte
                  e backup.
                </p>
              </div>
            </>
          )}
          {page === "editor" && draft && (
            <>
              <div className="page-heading">
                <div>
                  <div className="kicker">EDITOR DE BLOCOS</div>
                  <h1>{draft.title}</h1>
                  <p>{dirty ? "Alterações não salvas" : "Versão salva"}</p>
                </div>
                <div className="actions">
                  <button disabled={busy} onClick={() => save()}>
                    Salvar
                  </button>
                  <button
                    disabled={busy}
                    className="primary"
                    onClick={() => save(true)}
                  >
                    Salvar e preparar ↗
                  </button>
                </div>
              </div>
              <div className="editor-layout">
                <aside className="block-list">
                  <div className="section-label">ESPELHO DO ROTEIRO</div>
                  <p className="help">Arraste para reordenar. Pelo teclado: Alt + ↑ ou ↓. Ao salvar, a apresentação aberta é atualizada.</p>
                  {draft.blocks.map((b, i) => (
                    <button
                      key={b.id}
                      draggable={!busy}
                      onDragStart={e => { setDragged(b.id); e.dataTransfer.setData("text/plain", b.id); e.dataTransfer.effectAllowed = "move"; }}
                      onDragOver={e => { if (dragged) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; setDropTarget(b.id); } }}
                      onDrop={e => { e.preventDefault(); if (dragged) moveBlock(dragged, i); setDragged(null); setDropTarget(null); }}
                      onDragEnd={() => { setDragged(null); setDropTarget(null); }}
                      onKeyDown={e => { if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) { e.preventDefault(); moveBlock(b.id, i + (e.key === "ArrowUp" ? -1 : 1)); } }}
                      aria-label={`${i + 1}. ${b.title}. Arraste ou use Alt e setas para reordenar`}
                      className={`${i === active ? "active" : ""} ${dropTarget === b.id && dragged !== b.id ? "drop-target" : ""} ${dragged === b.id ? "dragging" : ""}`}
                      onClick={() => setActive(i)}
                    >
                      <span className="mono">
                        ⠿ {String(i + 1).padStart(2, "0")}
                      </span>
                      <span>
                        {b.title}
                        <small>
                          {b.duration} · {b.kind}
                        </small>
                      </span>
                    </button>
                  ))}
                  <button
                    onClick={() => {
                      update({ blocks: [...draft.blocks, newBlock()] });
                      setActive(draft.blocks.length);
                    }}
                  >
                    + Adicionar bloco
                  </button>
                </aside>
                <section className="editor-paper">
                  <div className="field-grid">
                    <label>
                      Título do roteiro
                      <input
                        maxLength={200}
                        value={draft.title}
                        onChange={(e) => update({ title: e.target.value })}
                      />
                    </label>
                    <label>
                      Programa / edição
                      <input
                        maxLength={200}
                        value={draft.program}
                        onChange={(e) => update({ program: e.target.value })}
                      />
                    </label>
                  </div>
                  <div className="block-heading">
                    <label>
                      Nome do bloco
                      <input
                        value={draft.blocks[active].title}
                        onChange={(e) => updateBlock({ title: e.target.value })}
                      />
                    </label>
                    <label>
                      Duração (MM:SS)
                      <input
                        value={draft.blocks[active].duration}
                        onChange={(e) =>
                          updateBlock({ duration: e.target.value })
                        }
                      />
                    </label>
                    <div className="kind-field">
                      <label htmlFor="block-kind-choice">Tipo</label>
                      <select
                        id="block-kind-choice"
                        value={kindChoice}
                        aria-describedby="block-kind-help"
                        onChange={(e) => updateBlock({
                          kind: e.target.value === "custom"
                            ? ""
                            : e.target.value === "nota coberta"
                              ? "Nota coberta"
                              : "Entrevista",
                        })}
                      >
                        <option value="nota coberta">Nota coberta</option>
                        <option value="entrevista">Entrevista</option>
                        <option value="custom">Outro tipo (digitar)</option>
                      </select>
                      {kindChoice === "custom" && (
                        <input
                          maxLength={100}
                          aria-label="Tipo personalizado"
                          aria-describedby="block-kind-help"
                          placeholder="Digite o tipo"
                          value={currentKind}
                          onChange={(e) => updateBlock({ kind: e.target.value })}
                        />
                      )}
                    </div>
                    <p id="block-kind-help" className="help block-kind-help">No TP 2, “Nota coberta” sublinha o texto. “Entrevista” mantém a fala sem sublinhado. Você também pode escolher “Outro tipo” e digitar.</p>
                  </div>
                  <label className="body-label">
                    Texto para leitura
                    <textarea
                      aria-label="Texto do bloco"
                      value={draft.blocks[active].text}
                      onChange={(e) => updateBlock({ text: e.target.value })}
                      placeholder="Escreva ou cole o texto deste bloco…"
                    />
                  </label>
                  <div className="editor-footer">
                    <span>
                      {
                        draft.blocks[active].text.split(/\s+/).filter(Boolean)
                          .length
                      }{" "}
                      palavras
                    </span>
                    <div className="actions">
                      <button
                        disabled={active === 0}
                        onClick={() => {
                          const blocks = [...draft.blocks];
                          [blocks[active - 1], blocks[active]] = [
                            blocks[active],
                            blocks[active - 1],
                          ];
                          update({ blocks });
                          setActive(active - 1);
                        }}
                      >
                        ↑ Mover bloco
                      </button>
                      <button
                        disabled={draft.blocks.length === 1}
                        onClick={() => {
                          if (confirm("Remover este bloco?")) {
                            update({
                              blocks: draft.blocks.filter(
                                (_, i) => i !== active,
                              ),
                            });
                            setActive(Math.max(0, active - 1));
                          }
                        }}
                      >
                        Remover bloco
                      </button>
                    </div>
                  </div>
                </section>
              </div>
              <div className="editor-bottom">
                <label>
                  Situação
                  <select
                    value={draft.status}
                    onChange={(e) =>
                      update({ status: e.target.value as Script["status"] })
                    }
                  >
                    <option>Em edição</option>
                    <option>Pronto</option>
                  </select>
                </label>
                <button
                  className="danger-link"
                  onClick={async () => {
                    if (confirm(`Excluir “${draft.title}”?`)) {
                      try {
                        await api("scripts/" + draft.id, "DELETE");
                        setScripts(await api<Script[]>("scripts"));
                        setDirty(false);
                        setDraft(null);
                        setPage("library");
                      } catch {
                        setNotice(
                          "Não foi possível excluir. Tente novamente.",
                        );
                      }
                    }
                  }}
                >
                  Excluir roteiro
                </button>
              </div>
            </>
          )}
          {page === "studio" && state.script && (
            <>
              <div className="page-heading">
                <div>
                  <div className="kicker">CONTROLE DE APRESENTAÇÃO</div>
                  <h1>{state.script.title}</h1>
                  <p>
                    {state.script.program} · {total} palavras
                  </p>
                </div>
                <div className="studio-view-actions">
                  <button
                    type="button"
                    aria-pressed={splitMonitor}
                    onClick={() => setSplitMonitor((value) => !value)}
                  >
                    {splitMonitor ? "Juntar telas" : "Dividir tela"}
                  </button>
                  <button className="primary" onClick={() => presenterOptions.current?.showModal()}>
                    Abrir tela do apresentador ↗
                  </button>
                </div>
              </div>
              <div className="studio-layout">
                <section className="monitor-panel">
                  <div
                    className={"monitor-previews" + (splitMonitor ? " split" : "")}
                    ref={monitorPreviews}
                    style={splitMonitor ? {
                      gridTemplateColumns: `${operatorPaneWidth}px 10px minmax(0, 1fr)`,
                    } : undefined}
                  >
                    {splitMonitor && (
                      <aside className="operator-reader" style={{ height: operatorPaneHeight }}>
                        <div className="operator-reader-header">
                          <span>LEITURA DO OPERADOR</span>
                          <div className="operator-zoom">
                            <button aria-label="Diminuir zoom" onClick={() => setOperatorZoom((zoom) => Math.max(50, zoom - 10))}>−</button>
                            <output>{operatorZoom}%</output>
                            <button aria-label="Aumentar zoom" onClick={() => setOperatorZoom((zoom) => Math.min(180, zoom + 10))}>+</button>
                          </div>
                        </div>
                        <div className="operator-reader-viewport">
                          <Prompter
                            session={state}
                            small
                            independent
                            fontSizeOverride={Math.max(16, state.settings.fontSize * operatorZoom / 100)}
                          />
                        </div>
                        <div
                          className="operator-height-resizer"
                          role="separator"
                          aria-label="Redimensionar altura da leitura do operador"
                          aria-orientation="horizontal"
                          aria-valuenow={operatorPaneHeight}
                          aria-valuemin={280}
                          aria-valuemax={Math.max(280, Math.min(window.innerHeight * 0.8, 900))}
                          tabIndex={0}
                          onKeyDown={(event) => keyMonitorResize("height", event)}
                          onPointerDown={(event) => beginMonitorResize("height", event)}
                          onPointerMove={moveMonitorResize}
                          onPointerUp={endMonitorResize}
                          onPointerCancel={endMonitorResize}
                        />
                      </aside>
                    )}
                    {splitMonitor && (
                      <div
                        className="monitor-width-resizer"
                        role="separator"
                        aria-label="Redimensionar largura da leitura do operador"
                        aria-orientation="vertical"
                        aria-valuenow={operatorPaneWidth}
                        aria-valuemin={220}
                        aria-valuemax={Math.max(220, (monitorPreviews.current?.clientWidth ?? 1000) - 230)}
                        tabIndex={0}
                        onKeyDown={(event) => keyMonitorResize("width", event)}
                        onPointerDown={(event) => beginMonitorResize("width", event)}
                        onPointerMove={moveMonitorResize}
                        onPointerUp={endMonitorResize}
                        onPointerCancel={endMonitorResize}
                      />
                    )}
                    <section className="presenter-preview">
                      <div className="monitor-header">
                        <span>RETORNO DO APRESENTADOR</span>
                        <span className={"tracking " + state.reading.state.toLowerCase()}>
                          {stateNames[state.reading.state]}
                        </span>
                      </div>
                      <Prompter session={state} small />
                    </section>
                  </div>
                  <div className="transport">
                    <button
                      onClick={() => send({ type: "manual", position: 0 })}
                      aria-label="Voltar ao início"
                    >
                      |←
                    </button>
                    <button
                      onClick={() =>
                        send({ type: "manual", position: position - 5 })
                      }
                    >
                      − 5
                    </button>
                    <button
                      className="primary"
                      onClick={() =>
                        send({ type: "manual", playing: !state.playing })
                      }
                    >
                      {state.playing ? "Pausar" : "Rolar manual"}
                    </button>
                    <button
                      onClick={() =>
                        send({ type: "manual", position: position + 5 })
                      }
                    >
                      + 5
                    </button>
                    <button
                      className="takeover"
                      onClick={() => send({ type: "manual" })}
                    >
                      Assumir manual <kbd>Esc</kbd>
                    </button>
                  </div>
                  <div className="position-control">
                    <input
                      aria-label="Posição no roteiro"
                      type="range"
                      min={0}
                      max={Math.max(0, total - 1)}
                      value={position}
                      onChange={(e) =>
                        send({
                          type: "manual",
                          position: Number(e.target.value),
                        })
                      }
                    />
                    <span className="mono">
                      {Math.min(position + 1, total)} / {total}
                    </span>
                  </div>
                  <div className="metrics">
                    <div>
                      <span>ALINHAMENTO</span>
                      <strong>
                        {Math.round(state.reading.confidence * 100)}
                        <small>%</small>
                      </strong>
                    </div>
                    <div>
                      <span>MOTOR</span>
                      <strong>
                        {state.reading.latency_ms}
                        <small> ms</small>
                      </strong>
                    </div>
                    <div>
                      <span>EXECUÇÃO</span>
                      <strong>
                        <small>Navegador</small>
                      </strong>
                    </div>
                  </div>
                  <section className="transcript">
                    <div className="section-label">
                      TRANSCRIÇÃO{" "}
                      {state.settings.provider === "simulator"
                        ? "· SIMULADOR"
                        : ""}
                    </div>
                    <p>
                      {state.transcript?.text ||
                        "A fala reconhecida aparecerá aqui."}
                    </p>
                    <small>
                      {state.transcript
                        ? state.transcript.final
                          ? "Resultado final"
                          : "Resultado parcial"
                        : "Aguardando entrada"}{" "}
                      · Confiança do reconhecimento:{" "}
                      {state.transcript?.confidence ?? "não fornecida"}
                    </small>
                  </section>
                  {state.error && (
                    <div role="status" className="notice">
                      {state.error}
                    </div>
                  )}
                  <div className="block-jumps">
                    {state.script.blocks.map((b, i) => (
                      <button
                        key={b.id}
                        onClick={() =>
                          send({
                            type: "manual",
                            position: words({
                              ...state.script!,
                              blocks: state.script!.blocks.slice(0, i),
                            }).length,
                          })
                        }
                      >
                        {String(i + 1).padStart(2, "0")} {b.title}
                      </button>
                    ))}
                  </div>
                </section>
                <aside className="settings-panel">
                  <div className="section-label">VISUAL DO TELEPROMPTER</div>
                  <label>
                    Modelo da tela
                    <select
                      value={state.settings.prompterStyle}
                      onChange={(e) =>
                        settings({ prompterStyle: e.target.value as Settings["prompterStyle"] })
                      }
                    >
                      <option value="tp2">TP 2 · Padrão</option>
                      <option value="classic">Padrão anterior</option>
                    </select>
                  </label>
                  <p className="help">O TP 2 organiza a retranca e o texto automaticamente. A tela do apresentador acompanha esta escolha.</p>
                  <GestureControl available={!!total} onAction={action => send({ type: 'gesture', action })} />
                  <div className="section-label">ENTRADA DE ÁUDIO</div>
                  <p className="help" role="status">{!health ? "Servidor desconectado: execute npm start na raiz." : state.settings.provider === "gemini" ? (health.gemini_configured ? "Chave Gemini configurada no servidor." : "Gemini sem chave: preencha GEMINI_API_KEY no .env e reinicie.") : (health.vosk_ready ? "Modelo Vosk instalado e disponível." : "Modelo local ausente: execute npm run setup.")}</p>
                  {!speechAvailable && <p className="help">Para liberar o microfone, abra localhost neste computador ou use HTTPS em outro dispositivo.</p>}
                  <label>
                    Reconhecimento
                    <select
                      value={state.settings.provider}
                      onChange={(e) =>
                        settings({
                          provider: e.target.value as Settings["provider"],
                        })
                      }
                    >
                      <option value="vosk">Vosk · IA local sem chave</option>
                      <option value="gemini">Gemini · API do servidor</option>
                      <option value="simulator">Simulador · sem áudio</option>
                    </select>
                  </label>
                  {state.settings.provider !== "simulator" ? (
                    <>
                      <p className="help">O microfone do navegador envia áudio ao backend. Vosk processa localmente; Gemini envia áudio ao Google usando a chave do servidor.</p>
                      <meter aria-label="Nível do microfone" min={0} max={0.25} value={state.level} style={{width: "100%"}} />
                      <p className="audio-status" role="status">{state.audioStarting ? "Conectando ao microfone e à IA…" : state.audio ? "● Microfone ligado" : "○ Microfone desligado"}</p>
                      <button
                        disabled={!connected}
                        onClick={() =>
                          send({
                            type: state.audio || state.audioStarting ? "audio_stop" : "audio_start",
                          })
                        }
                      >
                        {state.audioStarting ? "Cancelar conexão" : state.audio ? "Desligar microfone" : "Ligar microfone"}
                      </button>
                    </>
                  ) : (
                    <div className="simulator">
                      <label>
                        Transcrição de teste
                        <textarea
                          value={simulation}
                          onChange={(e) => setSimulation(e.target.value)}
                          placeholder="Digite um trecho do roteiro"
                        />
                      </label>
                      <button
                        disabled={!connected}
                        onClick={() =>
                          send({
                            type: "simulate",
                            text: simulation,
                            final: true,
                            utterance: uid(),
                          })
                        }
                      >
                        Enviar transcrição
                      </button>
                      <button
                        disabled={!connected}
                        onClick={() => send({ type: "silence" })}
                      >
                        Simular silêncio
                      </button>
                    </div>
                  )}
                  <button
                    className="auto-button"
                    disabled={!connected || !total}
                    onClick={() => send({ type: "auto" })}
                  >
                    Acompanhar por voz
                  </button>
                  <div className="section-label ruled">APRESENTADOR</div>
                  <label>
                    Tamanho da fonte{" "}
                    <output>{state.settings.fontSize} px</output>
                    <input
                      type="range"
                      min={24}
                      max={120}
                      value={state.settings.fontSize}
                      onChange={(e) =>
                        settings({ fontSize: Number(e.target.value) })
                      }
                    />
                  </label>
                  <label>
                    Linha de leitura <output>{state.settings.guide}%</output>
                    <input
                      type="range"
                      min={15}
                      max={70}
                      value={state.settings.guide}
                      onChange={(e) =>
                        settings({ guide: Number(e.target.value) })
                      }
                    />
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={state.settings.mirror}
                      onChange={(e) => settings({ mirror: e.target.checked })}
                    />{" "}
                    Espelhar horizontalmente
                  </label>
                  <label className="check">
                    <input type="checkbox" checked={state.settings.upsideDown} onChange={e => settings({ upsideDown: e.target.checked })} />
                    De cabeça para baixo
                  </label>
                  <label>
                    Ritmo manual{" "}
                    <output>{state.settings.speed} palavras/min</output>
                    <input
                      type="range"
                      min={5}
                      max={150}
                      value={state.settings.speed}
                      onChange={(e) =>
                        settings({ speed: Number(e.target.value) })
                      }
                    />
                  </label>
                  <label>
                    Pausa por silêncio{" "}
                    <output>{state.settings.silenceMs} ms</output>
                    <input
                      type="range"
                      min={200}
                      max={3000}
                      step={50}
                      value={state.settings.silenceMs}
                      onChange={(e) =>
                        settings({ silenceMs: Number(e.target.value) })
                      }
                    />
                  </label>
                  <button onClick={findMonitors}>Identificar telas</button>
                  <p className="help">
                    Espaço: rolar / pausar
                    <br />↑ ↓: ajustar posição · Esc: assumir manual
                  </p>
                </aside>
              </div>
            </>
          )}
        </main>
      </div>
      <footer className="app-footer">
        <span>PULSO / ESTÚDIO DE LEITURA</span>
        <span>
          {connected
            ? "SQLite · servidor local"
            : "IndexedDB · cópia local"}{" "}
          <i /> {new Date().getFullYear()}
        </span>
      </footer>
    </div>
  );
}
