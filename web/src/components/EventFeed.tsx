import { Activity, AudioLines, ChevronDown, TriangleAlert } from "lucide-react";
import { useId, useMemo, useState } from "react";
import type { LullabAIEvent } from "../lib/types";
import { alertTitle, isImportantAlert, isPetCoverAlert } from "../localAlerts";

const INITIAL_EVENT_LIMIT = 3;
const PAGE_SIZE = 15;
const TIME_FORMAT = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const DATE_FORMAT = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });

interface EventFeedProps {
  babyId: string;
  events: LullabAIEvent[];
  edgeBaseUrl: string;
}

export function EventFeed({ babyId, events, edgeBaseUrl }: EventFeedProps) {
  const [visibleCount, setVisibleCount] = useState(INITIAL_EVENT_LIMIT);
  const [olderEvents, setOlderEvents] = useState<LullabAIEvent[]>([]);
  const [hasMoreRemote, setHasMoreRemote] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState("");
  const historyId = useId();
  const headingId = useId();
  const today = new Date().toDateString();
  const baseUrl = edgeBaseUrl.replace(/\/$/, "");

  const alerts = useMemo(() => {
    const byId = new Map<string, LullabAIEvent>();
    for (const event of olderEvents) {
      byId.set(event.event_id, event);
    }
    for (const event of events) {
      byId.set(event.event_id, event);
    }
    return [...byId.values()]
      .filter(isImportantAlert)
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  }, [events, olderEvents]);

  const visibleAlerts = alerts.slice(0, visibleCount);
  const canShowMore = visibleCount < alerts.length || (alerts.length > 0 && hasMoreRemote);
  const canCollapse = visibleCount > INITIAL_EVENT_LIMIT;

  const handleSeeMore = async () => {
    if (loadingMore) return;
    const nextCount = visibleCount + PAGE_SIZE;
    if (alerts.length >= nextCount || !hasMoreRemote) {
      setVisibleCount(nextCount);
      return;
    }

    const oldestReal = [...alerts].reverse().find((event) => !event.simulated && /^evt_\d+_[0-9a-f]{6}$/.test(event.event_id));
    setLoadingMore(true);
    setLoadError("");
    try {
      const params = new URLSearchParams({
        baby_id: babyId,
        limit: String(PAGE_SIZE),
      });
      if (oldestReal) {
        params.set("before", oldestReal.event_id);
      }
      const response = await fetch(`${baseUrl}/events?${params.toString()}`);
      if (!response.ok) throw new Error("Could not load older events.");
      const data: { events?: LullabAIEvent[]; has_more?: boolean } = await response.json();
      const fetched = Array.isArray(data.events) ? data.events : [];
      if (fetched.length > 0) {
        setOlderEvents((previous) => {
          const byId = new Map(previous.map((event) => [event.event_id, event]));
          for (const event of fetched) {
            byId.set(event.event_id, event);
          }
          return [...byId.values()];
        });
      }
      setHasMoreRemote(Boolean(data.has_more) && fetched.length > 0);
      setVisibleCount(nextCount);
    } catch (failure) {
      setLoadError(failure instanceof Error ? failure.message : "Could not load older events.");
      if (alerts.length > visibleCount) {
        setVisibleCount(alerts.length);
      }
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <section className="history" aria-labelledby={headingId}>
      <div className="section-bar">
        <h2 id={headingId}>Recent events</h2>
        {alerts.length > 0 && alerts.every((event) => new Date(event.created_at).toDateString() === today) && (
          <span className="section-caption">Today</span>
        )}
      </div>
      <div id={historyId}>
        {visibleAlerts.map((event) => {
          const analysis = event.ai_analysis;
          const petCover = isPetCoverAlert(event);
          const urgent = petCover || event.trigger_type === "BAND_ROLLOVER" ||
            event.trigger_type === "BREATHING_ANOMALY" || analysis?.safety_alert || analysis?.urgency === "CRITICAL";
          const label = event.simulated ? "Simulated" : urgent ? "Check now" :
            event.cloud_review === "REVIEWED" ? "Reviewed by Gemini" : analysis ? "Reviewed" : "Detected locally";
          const soundDescription = event.edge_metrics.audio_kind === "DOG_VOCALIZATION"
            ? "The detector heard a sound that resembled a dog vocalization."
            : "The detector heard a sound that resembled crying.";
          const Icon = urgent ? TriangleAlert : event.trigger_type === "CRY" ? AudioLines : Activity;
          const created = new Date(event.created_at);
          const time = Number.isNaN(created.getTime())
            ? "Unknown time"
            : `${created.toDateString() === today ? "" : DATE_FORMAT.format(created) + " "}${TIME_FORMAT.format(created)}`;
          const video = event.media?.local_video_path;
          const image = event.media?.local_snapshot_path;
          const localMedia = video || image;

          return (
            <details className="event" key={event.event_id}>
              <summary>
                <span className={`event-icon${urgent || event.trigger_type === "CRY" ? " attention" : ""}`}>
                  <Icon aria-hidden="true" />
                </span>
                <span className="event-summary">
                  <strong>{alertTitle(event)}</strong>
                  <span>
                    <time dateTime={event.created_at}>{time}</time> · {label}
                  </span>
                </span>
                <ChevronDown className="chevron" aria-hidden="true" />
              </summary>
              <div className="event-detail">
                {event.cloud_review === "PENDING" && <p>Gemini review pending.</p>}
                {event.cloud_review === "UNAVAILABLE" && <p>Gemini review unavailable.</p>}
                {event.media?.local_video_unavailable && <p>Video is no longer stored on Edge.</p>}
                {analysis?.title_th && <p className="event-result" lang="th">{analysis.title_th}</p>}
                <p lang={analysis?.reason_hypothesis_th ? "th" : undefined}>
                  {analysis?.reason_hypothesis_th || (petCover
                    ? "The detector spotted what may be a blanket over the dog's face."
                    : event.trigger_type === "CRY" ? soundDescription : label)}
                </p>
                {analysis?.recommended_action_th && <p lang="th">{analysis.recommended_action_th}</p>}
                {localMedia?.startsWith("/media/") && (
                  <a className="text-action" href={baseUrl + localMedia} target="_blank" rel="noreferrer">
                    {video ? "View clip" : "View snapshot"}
                  </a>
                )}
                {video && event.media?.local_video_has_audio !== true && (
                  <p>Audio was not recorded for this clip.</p>
                )}
              </div>
            </details>
          );
        })}
        {!visibleAlerts.length && <p className="section-caption">No events yet</p>}
      </div>
      {loadError && <p className="section-caption" role="alert">{loadError}</p>}
      {(canShowMore || canCollapse) && (
        <div className="history-actions">
          {canShowMore && (
            <button
              type="button"
              className="text-action history-toggle"
              aria-controls={historyId}
              disabled={loadingMore}
              onClick={handleSeeMore}
            >
              {loadingMore ? "Loading…" : "See more"} <ChevronDown aria-hidden="true" />
            </button>
          )}
          {canCollapse && (
            <button
              type="button"
              className="text-action history-toggle"
              aria-controls={historyId}
              aria-expanded="true"
              onClick={() => setVisibleCount(INITIAL_EVENT_LIMIT)}
            >
              See less <ChevronDown aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </section>
  );
}
