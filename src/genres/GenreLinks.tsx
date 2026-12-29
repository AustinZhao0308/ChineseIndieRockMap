import { Fragment } from "react";
import { Link } from "react-router-dom";
import { bandTags, findGenre, genrePath } from "./catalog";

export function GenreLinks({ id, raw, embedded }: { id?: number; raw: string; embedded: boolean }) {
  return <>{bandTags(id, raw).map((name, index) => {
    const genre = findGenre(name);
    return <Fragment key={name}>
      {index > 0 && <span className="opacity-60"> / </span>}
      {genre && !embedded ? <Link to={genrePath(genre)} className="underline decoration-current/30 underline-offset-4 hover:text-orange-400"
        aria-label={"按风格探索 " + name}>{name}</Link> : name}
    </Fragment>;
  })}</>;
}
