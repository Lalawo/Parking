import { useEffect, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Clock3, Plus, Save } from "lucide-react";
import { PortalDataError } from "@/components/portal-data-error";
import {
  getListLocalInstallationProjectAssigneesQueryKey,
  getListLocalInstallationProjectsQueryKey,
  useCreateLocalInstallationProject,
  useListLocalInstallationProjectAssignees,
  useListLocalInstallationProjects,
  useUpdateLocalInstallationProject,
  type InstallationProject,
  type InstallationProjectInputStatus,
  type InstallationProjectMilestoneInput,
  type LocalInstallation,
} from "@workspace/api-client-react";

const PROJECT_STATUS_LABEL: Record<InstallationProjectInputStatus, string> = {
  planned: "Đã lên kế hoạch",
  in_progress: "Đang triển khai",
  blocked: "Đang vướng mắc",
  completed: "Đã bàn giao",
  cancelled: "Đã hủy",
};
const MILESTONE_LABEL = { planned: "Chưa thực hiện", in_progress: "Đang thực hiện", completed: "Hoàn tất" } as const;
const emptyMilestone = (): InstallationProjectMilestoneInput => ({ title: "", dueDate: null, status: "planned" });
const formatDate = (date: string | null) => date ? new Date(`${date.slice(0, 10)}T00:00:00`).toLocaleDateString("vi-VN") : "Chưa xác định";
const inputDate = (date: string | null) => date?.slice(0, 10) ?? "";

type Draft = {
  installationId: number | "";
  name: string;
  description: string;
  ownerUserId: number | "";
  status: InstallationProjectInputStatus;
  progress: string;
  startDate: string;
  targetHandoverDate: string;
  milestones: InstallationProjectMilestoneInput[];
};
const newDraft = (installationId: number | ""): Draft => ({
  installationId, name: "", description: "", ownerUserId: "", status: "planned",
  progress: "0", startDate: "", targetHandoverDate: "", milestones: [],
});
const draftFor = (project: InstallationProject): Draft => ({
  installationId: project.localInstallationId,
  name: project.name,
  description: project.description,
  ownerUserId: project.ownerUserId ?? "",
  status: project.status,
  progress: String(project.progress),
  startDate: inputDate(project.startDate),
  targetHandoverDate: inputDate(project.targetHandoverDate),
  milestones: project.milestones.map(({ title, dueDate, status }) => ({ title, dueDate, status })),
});

export default function InstallationProjects({ installations }: { installations: LocalInstallation[] }) {
  const queryClient = useQueryClient();
  const projectsQuery = useListLocalInstallationProjects({ query: { queryKey: getListLocalInstallationProjectsQueryKey(), refetchOnWindowFocus: true, staleTime: 15_000 } });
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState<Draft>(() => newDraft(installations[0]?.id ?? ""));
  const [message, setMessage] = useState("");
  const selectedProject = projectsQuery.data?.find((project) => project.id === editingId);
  const selectedInstallation = installations.find((item) => item.id === draft.installationId);
  const assigneesQuery = useListLocalInstallationProjectAssignees(
    { installationId: typeof draft.installationId === "number" ? draft.installationId : 0 },
    { query: { queryKey: getListLocalInstallationProjectAssigneesQueryKey({ installationId: typeof draft.installationId === "number" ? draft.installationId : 0 }), enabled: typeof draft.installationId === "number" && draft.installationId > 0 } },
  );
  const createMutation = useCreateLocalInstallationProject();
  const updateMutation = useUpdateLocalInstallationProject();
  const saving = createMutation.isPending || updateMutation.isPending;
  const assignees = assigneesQuery.data ?? [];
  const eligibleOwner = assignees.some((person) => person.id === draft.ownerUserId);

  useEffect(() => {
    if (selectedProject) setDraft(draftFor(selectedProject));
  }, [selectedProject]);

  useEffect(() => {
    if (draft.installationId === "" && installations.length > 0) {
      setDraft((current) => current.installationId === "" ? { ...current, installationId: installations[0].id } : current);
    }
  }, [draft.installationId, installations]);

  const invalidate = async () => queryClient.invalidateQueries({ queryKey: getListLocalInstallationProjectsQueryKey() });
  const beginNew = () => {
    setEditingId(null);
    setMessage("");
    setDraft(newDraft(installations[0]?.id ?? ""));
  };
  const selectProject = (project: InstallationProject) => {
    setEditingId(project.id);
    setMessage("");
    setDraft(draftFor(project));
  };
  const updateMilestone = (index: number, changes: Partial<InstallationProjectMilestoneInput>) => {
    setDraft((current) => ({
      ...current,
      milestones: current.milestones.map((milestone, row) => row === index ? { ...milestone, ...changes } : milestone),
    }));
  };
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setMessage("");
    if (!selectedInstallation || typeof draft.ownerUserId !== "number" || !eligibleOwner) {
      setMessage("Chọn một installation và người phụ trách đang được gán vào installation đó.");
      return;
    }
    const milestones = draft.milestones
      .filter((milestone) => milestone.title.trim())
      .map((milestone) => ({ ...milestone, title: milestone.title.trim() }));
    const data = {
      name: draft.name.trim(),
      description: draft.description.trim(),
      ownerUserId: draft.ownerUserId,
      status: draft.status,
      progress: Number(draft.progress),
      startDate: draft.startDate || null,
      targetHandoverDate: draft.targetHandoverDate || null,
      milestones,
    };
    try {
      const saved = editingId === null
        ? await createMutation.mutateAsync({
          data: { ...data, localInstallationId: selectedInstallation.id },
        })
        : await updateMutation.mutateAsync({ id: editingId, data });
      setEditingId(saved.id);
      setDraft(draftFor(saved));
      setMessage("Đã lưu dự án và cập nhật lịch sử thay đổi.");
      await invalidate();
    } catch {
      setMessage("Không lưu được dự án. Hãy kiểm tra quyền truy cập và thử lại.");
    }
  };

  return <section className="overflow-hidden rounded-xl border border-border bg-card" data-testid="installation-projects-panel">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-primary">Theo dõi bàn giao</p>
        <h2 className="mt-1 text-lg font-bold">Dự án lắp đặt</h2>
        <p className="mt-1 text-sm text-muted-foreground">Tiến độ, người phụ trách và mốc bàn giao được lưu trong hệ thống.</p>
      </div>
      <button type="button" onClick={beginNew} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground hover:opacity-90" data-testid="button-new-installation-project">
        <Plus className="h-4 w-4" /> Tạo dự án
      </button>
    </div>
    {projectsQuery.isError && <PortalDataError error={projectsQuery.error} message="Không tải được dự án đã lưu. Không hiển thị dữ liệu mẫu."
      onRetry={() => void projectsQuery.refetch()} className="m-4" />}
    <div className="grid gap-0 xl:grid-cols-[minmax(0,1fr)_minmax(360px,0.9fr)]">
      <div className="divide-y divide-border">
        {projectsQuery.isLoading ? <p role="status" className="p-5 text-sm text-muted-foreground">Đang tải dự án đã lưu…</p>
          : projectsQuery.data?.length ? projectsQuery.data.map((project) => (
            <button key={project.id} type="button" onClick={() => selectProject(project)} className={`block w-full p-4 text-left transition-colors hover:bg-muted/30 ${editingId === project.id ? "bg-primary/5" : ""}`} data-testid={`installation-project-${project.id}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div><p className="font-semibold">{project.name}</p><p className="mt-1 text-xs text-muted-foreground">{project.partnerName} · {project.lotName} · {project.installationName}</p></div>
                <span className="rounded-full border border-border px-2 py-1 text-xs font-medium">{PROJECT_STATUS_LABEL[project.status]}</span>
              </div>
              <div className="mt-3 flex items-center justify-between gap-3 text-xs text-muted-foreground">
                <span>{project.ownerName ?? "Chưa phân công"} · bàn giao {formatDate(project.targetHandoverDate)}</span>
                <span className="font-semibold tabular-nums">{project.progress}%</span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary transition-all" style={{ width: `${project.progress}%` }} /></div>
              {project.milestones.length > 0 && <ul className="mt-3 space-y-1 text-xs text-muted-foreground">
                {project.milestones.slice(0, 2).map((milestone) => <li key={milestone.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span>{milestone.title} · {MILESTONE_LABEL[milestone.status]}</span><span>{formatDate(milestone.dueDate)}</span>
                </li>)}
                {project.milestones.length > 2 && <li>+{project.milestones.length - 2} mốc khác</li>}
              </ul>}
            </button>
          )) : <div className="p-6 text-sm text-muted-foreground" data-testid="empty-installation-projects">Chưa có dự án lắp đặt được lưu trong phạm vi này.</div>}
      </div>

      <div className="border-t border-border p-4 xl:border-l xl:border-t-0">
        <form className="space-y-3" onSubmit={(event) => void save(event)} data-testid="form-installation-project">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-bold">{editingId === null ? "Dự án mới" : "Cập nhật dự án"}</h3>
            {editingId !== null && <span className="text-xs text-muted-foreground">Mã #{editingId}</span>}
          </div>
          {installations.length === 0 ? <p className="rounded-lg bg-muted/40 p-3 text-sm text-muted-foreground">Chưa có Local Installation nào trong phạm vi được giao.</p> : <>
            <label className="block text-sm font-medium">Local Installation · đối tác · bãi
              <select required value={draft.installationId} disabled={editingId !== null} onChange={(event) => setDraft((current) => ({ ...current, installationId: Number(event.target.value), ownerUserId: "" }))} className="mt-1 min-h-10 w-full rounded-lg border border-input bg-background px-3" data-testid="select-project-installation">
                <option value="">Chọn installation</option>
                {installations.map((installation) => <option key={installation.id} value={installation.id}>{installation.name} · {installation.partnerName} · {installation.lotName}</option>)}
              </select>
            </label>
            <label className="block text-sm font-medium">Tên dự án
              <input required maxLength={160} value={draft.name} onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))} className="mt-1 min-h-10 w-full rounded-lg border border-input bg-background px-3" data-testid="input-project-name" />
            </label>
            <label className="block text-sm font-medium">Người phụ trách
              <select required value={draft.ownerUserId} onChange={(event) => setDraft((current) => ({ ...current, ownerUserId: event.target.value ? Number(event.target.value) : "" }))} disabled={assigneesQuery.isLoading || assignees.length === 0} className="mt-1 min-h-10 w-full rounded-lg border border-input bg-background px-3" data-testid="select-project-owner">
                <option value="">{assigneesQuery.isLoading ? "Đang tải người được gán…" : "Chọn kỹ thuật viên"}</option>
                {assignees.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
              </select>
              {assigneesQuery.isError && <PortalDataError error={assigneesQuery.error} message="Không tải được danh sách kỹ thuật viên."
                onRetry={() => void assigneesQuery.refetch()} className="mt-2" />}
            </label>
            <label className="block text-sm font-medium">Mô tả
              <textarea rows={2} maxLength={2000} value={draft.description} onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))} className="mt-1 w-full rounded-lg border border-input bg-background px-3 py-2" />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-sm font-medium">Trạng thái
                <select value={draft.status} onChange={(event) => setDraft((current) => ({ ...current, status: event.target.value as InstallationProjectInputStatus }))} className="mt-1 min-h-10 w-full rounded-lg border border-input bg-background px-2" data-testid="select-project-status">
                  {Object.entries(PROJECT_STATUS_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
              <label className="block text-sm font-medium">Tiến độ (%)
                <input type="number" min={0} max={100} required value={draft.progress} onChange={(event) => setDraft((current) => ({ ...current, progress: event.target.value }))} className="mt-1 min-h-10 w-full rounded-lg border border-input bg-background px-3" data-testid="input-project-progress" />
              </label>
              <label className="block text-sm font-medium">Ngày bắt đầu
                <input type="date" value={draft.startDate} onChange={(event) => setDraft((current) => ({ ...current, startDate: event.target.value }))} className="mt-1 min-h-10 w-full rounded-lg border border-input bg-background px-2" />
              </label>
              <label className="block text-sm font-medium">Mốc bàn giao dự kiến
                <input type="date" value={draft.targetHandoverDate} onChange={(event) => setDraft((current) => ({ ...current, targetHandoverDate: event.target.value }))} className="mt-1 min-h-10 w-full rounded-lg border border-input bg-background px-2" data-testid="input-project-handover-date" />
              </label>
            </div>

            <div className="rounded-lg border border-border p-3">
              <div className="flex items-center justify-between gap-2">
                <div><p className="text-sm font-semibold">Mốc công việc</p><p className="text-xs text-muted-foreground">Các mốc sẽ được lưu cùng dự án.</p></div>
                <button type="button" disabled={draft.milestones.length >= 30} onClick={() => setDraft((current) => ({ ...current, milestones: [...current.milestones, emptyMilestone()] }))} className="inline-flex min-h-9 items-center gap-1 rounded-md border border-border px-2 text-xs font-semibold disabled:opacity-50" data-testid="button-add-project-milestone"><Plus className="h-3.5 w-3.5" /> Thêm mốc</button>
              </div>
              {draft.milestones.length === 0 ? <p className="mt-3 text-xs text-muted-foreground">Chưa thêm mốc chi tiết.</p> : <div className="mt-3 space-y-2">
                {draft.milestones.map((milestone, index) => <div key={index} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_145px_130px_auto]">
                  <input aria-label={`Tên mốc ${index + 1}`} maxLength={160} value={milestone.title} onChange={(event) => updateMilestone(index, { title: event.target.value })} placeholder={`Tên mốc ${index + 1}`} className="min-h-9 min-w-0 rounded-md border border-input bg-background px-2 text-sm" />
                  <input aria-label={`Hạn mốc ${index + 1}`} type="date" value={milestone.dueDate ?? ""} onChange={(event) => updateMilestone(index, { dueDate: event.target.value || null })} className="min-h-9 rounded-md border border-input bg-background px-2 text-xs" />
                  <select aria-label={`Trạng thái mốc ${index + 1}`} value={milestone.status} onChange={(event) => updateMilestone(index, { status: event.target.value as InstallationProjectMilestoneInput["status"] })} className="min-h-9 rounded-md border border-input bg-background px-2 text-xs">
                    {Object.entries(MILESTONE_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                  <button type="button" aria-label={`Xóa mốc ${index + 1}`} onClick={() => setDraft((current) => ({ ...current, milestones: current.milestones.filter((_, row) => row !== index) }))} className="min-h-9 rounded-md px-2 text-sm text-muted-foreground hover:bg-muted">×</button>
                </div>)}
              </div>}
            </div>
            {message && <p role={message.startsWith("Đã lưu") ? "status" : "alert"} className={`text-sm ${message.startsWith("Đã lưu") ? "text-emerald-700" : "text-rose-700"}`}>{message}</p>}
            <button type="submit" disabled={saving || !selectedInstallation || !eligibleOwner} className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50" data-testid="button-save-installation-project">
              {editingId === null ? <Plus className="h-4 w-4" /> : <Save className="h-4 w-4" />}{saving ? "Đang lưu…" : editingId === null ? "Tạo và lưu dự án" : "Lưu cập nhật"}
            </button>
          </>}
        </form>
        {selectedProject && <section className="mt-5 border-t border-border pt-4" aria-label="Lịch sử dự án" data-testid="installation-project-history">
          <h3 className="font-semibold">Lịch sử thay đổi</h3>
          {selectedProject.history.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">Chưa có thay đổi được ghi nhận.</p> : <ol className="mt-3 max-h-64 space-y-2 overflow-y-auto">
            {selectedProject.history.map((event) => <li key={event.id} className="rounded-lg border border-border p-3 text-sm">
              <p className="font-medium">{event.eventType === "project_created" ? "Tạo dự án" : event.eventType === "status_changed" ? "Đổi trạng thái" : event.eventType === "progress_changed" ? "Cập nhật tiến độ" : event.eventType === "status_and_progress_changed" ? "Đổi trạng thái và tiến độ" : event.eventType === "milestones_updated" ? "Cập nhật mốc bàn giao" : "Cập nhật thông tin dự án"}</p>
              {event.previousStatus !== null && event.newStatus !== null && <p className="mt-1 text-xs text-muted-foreground">{PROJECT_STATUS_LABEL[event.previousStatus as InstallationProjectInputStatus] ?? event.previousStatus} → {PROJECT_STATUS_LABEL[event.newStatus as InstallationProjectInputStatus] ?? event.newStatus}</p>}
              {event.previousProgress !== null && event.newProgress !== null && <p className="mt-1 text-xs text-muted-foreground">{event.previousProgress}% → {event.newProgress}%</p>}
              <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground"><Clock3 className="h-3.5 w-3.5" />{event.changedByName} · {new Date(event.changedAt).toLocaleString("vi-VN")}</p>
            </li>)}
          </ol>}
        </section>}
      </div>
    </div>
    <div className="flex items-center gap-2 border-t border-border bg-muted/20 px-4 py-3 text-xs text-muted-foreground"><CalendarDays className="h-3.5 w-3.5" />Dự án luôn hiển thị đối tác và bãi từ Local Installation đã chọn.</div>
  </section>;
}
