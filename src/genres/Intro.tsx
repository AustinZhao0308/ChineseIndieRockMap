import type { Genre } from "./catalog";
import notes from "./listening.json";
import references from "./references.json";

const guides: Record<string, string> = notes;
const sources: Record<string, Record<string, string>> = references;

export function Intro({genre}: {genre: Genre}) {
  const note = guides[genre.name];
  const source = sources[genre.name];
  return <div className="gx-intro">
    <p>{note || "该风格的中文介绍还在整理中。"}</p>
    {note && <small>{source
      ? <>参考 {Object.entries(source).map(([name, url], index) =>
          <span key={name}>{index > 0 && " · "}<a href={url} target="_blank" rel="noopener noreferrer">{name} ↗</a></span>)}</>
      : "本站整理"}</small>}
  </div>;
}
