import type { Genre } from "./catalog";
import notes from "./listening.json";
import references from "./references.json";

const guides: Record<string, string> = notes;
const sources: Record<string, Record<string, string>> = references;

export function Intro({genre}: {genre: Genre}) {
  const note = guides[genre.name];
  const refs = Object.entries(sources[genre.name] ?? {});
  return <div className="gx-intro">
    <p>{note || "该风格的中文介绍还在整理中。"}{note && refs.length > 0 &&
      <sup className="gx-citations">&#8288;{refs.map(([name, url], index) =>
        <a key={name} href={url} target="_blank" rel="noopener noreferrer"
          title={name} aria-label={`参考资料 ${index+1}，${name}（新窗口打开）`}>[{index+1}]</a>
      )}</sup>}
    </p>
  </div>;
}
