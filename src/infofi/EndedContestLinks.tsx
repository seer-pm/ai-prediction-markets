import { TAB_CONTESTS } from "@/utils/contests";
import { CONTESTS_PATH } from "@/utils/views";

const ENDED = TAB_CONTESTS.filter((contest) => contest.finished);

/**
 * The start page's short way to a past contest, under the live ones: their cards are far down the
 * page. Names and order are the contest list's own. Plain links, so a new tab works, and
 * `useInAppLinks` switches the view for a plain click. It needs no market data.
 */
export function EndedContestLinks() {
  if (!ENDED.length) return null;
  return (
    <nav className="dp-past" aria-labelledby="dp-past-h">
      <span className="dp-past-h" id="dp-past-h">
        Ended contests
      </span>
      <ul>
        {ENDED.map((contest) => (
          <li key={contest.id}>
            <a className="sa-link" href={`${CONTESTS_PATH}/${contest.id}`}>
              {contest.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
