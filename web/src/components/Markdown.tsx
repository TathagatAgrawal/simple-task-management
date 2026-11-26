// Draws markdown (see markdown.ts) as ordinary elements, with @people as pills and #tasks as links that preview their title.
import type { ComponentChildren } from "preact";
import { board, openTask, people } from "../state";
import { type Block, type Inline, parseMarkdown } from "../markdown";

/** A person written as @username: their name as a pill; someone no longer here stays as typed. */
function Mention({ name }: { name: string }) {
  const person = people.value.find((p) => p.username.toLowerCase() === name.toLowerCase());
  return person ? (
    <span class="mn" title={`@${person.username}`}>
      @{person.name}
    </span>
  ) : (
    <span class="mn gone" title="Not someone on the board">
      @{name}
    </span>
  );
}

/** A task written as #12: a link with its title when the board knows it. */
function TaskRef({ id }: { id: number }) {
  const b = board.value;
  const card = b ? [...b.todo, ...b.doing, ...b.done].find((c) => c.id === id) : undefined;
  const title = card && card.title.length > 30 ? `${card.title.slice(0, 29)}…` : card?.title;
  return (
    <a
      class="rf"
      href={`#/task/${id}`}
      title={card ? `${card.title} · ${card.due_label}` : `Task #${id}`}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey) return; // let the browser open a new tab
        e.preventDefault();
        openTask(id);
      }}
    >
      {card && <span class={`status-dot ${card.status}`} />}#{id}
      {title ? ` ${title}` : ""}
    </a>
  );
}

function renderInline(parts: Inline[]): ComponentChildren {
  return parts.map((p, i) => {
    switch (p.t) {
      case "text":
        return p.v;
      case "strong":
        return <strong key={i}>{renderInline(p.c)}</strong>;
      case "em":
        return <em key={i}>{renderInline(p.c)}</em>;
      case "del":
        return <s key={i}>{renderInline(p.c)}</s>;
      case "code":
        return <code key={i}>{p.v}</code>;
      case "link":
        return (
          <a key={i} href={p.href} target="_blank" rel="noopener noreferrer">
            {renderInline(p.c)}
          </a>
        );
      case "mention":
        return <Mention key={i} name={p.name} />;
      case "ref":
        return <TaskRef key={i} id={p.id} />;
      case "br":
        return <br key={i} />;
    }
  });
}

function renderBlocks(blocks: Block[], onToggle?: (line: number) => void): ComponentChildren {
  return blocks.map((b, i) => {
    switch (b.t) {
      case "h":
        return b.level === 2 ? <h4 key={i}>{renderInline(b.c)}</h4> : <h5 key={i}>{renderInline(b.c)}</h5>;
      case "p":
        return <p key={i}>{renderInline(b.c)}</p>;
      case "quote":
        return <blockquote key={i}>{renderInline(b.c)}</blockquote>;
      case "hr":
        return <hr key={i} />;
      case "code":
        return (
          <pre key={i}>
            <code>{b.v}</code>
          </pre>
        );
      case "list": {
        const items = b.items.map((item) => (
          <li key={item.line} class={item.checked === null ? "" : "task-item"}>
            {item.checked === null ? (
              renderInline(item.c)
            ) : (
              <label class={`md-check${item.checked ? " done" : ""}`}>
                <input type="checkbox" checked={item.checked} disabled={!onToggle} onChange={() => onToggle?.(item.line)} />
                <span>{renderInline(item.c)}</span>
              </label>
            )}
            {renderBlocks(item.children, onToggle)}
          </li>
        ));
        return b.ordered ? <ol key={i}>{items}</ol> : <ul key={i}>{items}</ul>;
      }
      case "table":
        return (
          <div class="md-table" key={i}>
            <table>
              <thead>
                <tr>
                  {b.head.map((cell, c) => (
                    <th key={c} style={b.align[c] ? { textAlign: b.align[c]! } : undefined}>
                      {renderInline(cell)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, c) => (
                      <td key={c} style={b.align[c] ? { textAlign: b.align[c]! } : undefined}>
                        {renderInline(cell)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
    }
  });
}

/** Notes or a comment as formatted text. Give ``onToggle`` to make checklist boxes tickable. */
export function Md({ text, onToggle }: { text: string; onToggle?: (line: number) => void }) {
  return <div class="md">{renderBlocks(parseMarkdown(text), onToggle)}</div>;
}
