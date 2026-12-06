import { Page, Tabs, useQueryParam, useSites } from "./shared";
import { EventsPanel } from "./access";

/** Lane operator: entry/exit reads on the assigned lanes, the exceptions still to settle, and the reads of the current shift. */
export default function StaffCardEventsPage() {
  const { sites } = useSites();
  const [tab, setTab] = useQueryParam("tab", "events");
  return <Page testId="page-cards-staff-events" eyebrow="VẬN HÀNH LÀN" title="Lượt ra vào bằng thẻ"
    description="Các lượt quẹt thẻ và đọc biển số trên những làn bạn được phân công, các lượt bị từ chối cần xử lý và lịch sử trong ca của bạn.">
    <Tabs tabs={[{ key: "events", label: "Lượt ra vào" }, { key: "exceptions", label: "Ngoại lệ cần xử lý" }, { key: "shift", label: "Lịch sử ca của tôi" }]} value={tab} onChange={setTab} />
    {tab === "events" && <EventsPanel key="events" sites={sites} preset="all" />}
    {tab === "exceptions" && <EventsPanel key="exceptions" sites={sites} preset="review" />}
    {tab === "shift" && <EventsPanel key="shift" sites={sites} preset="shift" />}
  </Page>;
}
