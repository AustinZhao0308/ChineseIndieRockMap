import { Link } from "react-router-dom";
import { BadgeCheck, Disc3, Guitar, MapPin, Settings2 } from "lucide-react";
import type { ReactNode } from "react";

type Identity = { kind: string; id: number; name: string };
const roles = [
  { kind: "band", title: "乐队成员", icon: Guitar },
  { kind: "label", title: "厂牌", icon: Disc3 },
  { kind: "venue", title: "场地", icon: MapPin },
];

export function ProfileCredits({
  name,
  avatar,
  city,
  writer,
  identities = [],
  share,
  managing,
  toggle,
}: {
  name: string;
  avatar: ReactNode;
  city?: string;
  writer: boolean;
  identities?: Identity[];
  share: ReactNode;
  managing: boolean;
  toggle?: () => void;
}) {
  const groups = roles
    .map((role) => ({
      ...role,
      members: identities.filter((item) => item.kind === role.kind),
    }))
    .filter((group) => group.members.length);
  const action = managing ? "收起身份管理" : "身份认领与管理";
  return (
    <div className="@container">
      <div className="flex items-center gap-3">
        <div className="grid size-12 shrink-0 place-items-center rounded-full bg-orange-300/10 text-xl @sm:size-14">
          {avatar}
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xl font-bold tracking-tight @sm:text-2xl">
            <span className="wrap-anywhere">
              {name}
              {groups.length > 0 && (
                <BadgeCheck
                  role="img"
                  aria-label="身份已认证"
                  className="ml-1.5 inline-block size-5 align-middle fill-orange-400 text-[#181614]"
                />
              )}
            </span>
            {writer && (
              <small className="border-l border-white/20 pl-2 text-xs font-normal tracking-normal text-stone-400">
                作者
              </small>
            )}
          </h1>
          {city && <p className="mt-1 text-sm text-stone-400">{city}</p>}
        </div>
        {toggle && (
          <button
            type="button"
            title={action}
            aria-label={action}
            aria-expanded={managing}
            onClick={toggle}
            className="grid size-10 place-items-center rounded-full text-stone-400 hover:bg-white/5 hover:text-white aria-expanded:text-orange-300"
          >
            <Settings2 size={18} />
          </button>
        )}
        {share}
      </div>
      {groups.length > 0 && (
        <div className="mt-5 flex items-center gap-6 border-t border-white/15 pt-4">
          <dl className="grid min-w-0 flex-1 gap-y-2.5">
            {groups.map(({ kind, title, icon: Icon, members }) => (
              <div
                key={kind}
                className="grid grid-cols-[5rem_minmax(0,1fr)] items-start gap-2 @sm:gap-4"
              >
                <dt className="flex items-center gap-2 text-xs leading-6 text-[#dfa477]">
                  <Icon size={15} aria-hidden="true" />
                  {title}
                </dt>
                <dd className="flex flex-wrap gap-x-1 @sm:gap-x-2 font-[Georgia,serif] text-sm leading-6 italic text-stone-100 @sm:text-[19px]">
                  {members.map((item, index) => (
                    <span key={item.id} className="min-w-0 wrap-anywhere">
                      {index > 0 && (
                        <span
                          aria-hidden
                          className="mr-1 @sm:mr-2 text-stone-600"
                        >
                          /
                        </span>
                      )}
                      <Link
                        className="hover:text-orange-300"
                        to={"/community/org" + kind + "/" + item.id}
                      >
                        {item.name}
                      </Link>
                    </span>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
          <svg
            aria-hidden="true"
            viewBox="0 0 128 52"
            className="hidden w-28 shrink-0 text-orange-400/75 @[34rem]:block"
          >
            {Array.from({ length: 42 }, (_, i) => {
              const amplitude =
                2 + Math.abs(Math.sin(i * 0.26) * Math.cos(i * 1.72)) * 21;
              return (
                <path
                  key={i}
                  d={`M${2 + i * 3} ${26 - amplitude}v${amplitude * 2}`}
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              );
            })}
          </svg>
        </div>
      )}
    </div>
  );
}
