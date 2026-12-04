import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Pencil, Save } from "lucide-react";
import {
  getListStaffQueryKey,
  useUpdateStaff,
  type CreateStaffRequest,
  type StaffMember,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Form } from "@/components/ui/form";
import { useForm } from "react-hook-form";

type StaffProfileValues = Pick<CreateStaffRequest, "name" | "email" | "phone" | "role" | "shift" | "status">;

const roles: Array<{ value: StaffMember["role"]; label: string }> = [
  { value: "parking_manager", label: "Quản lý bãi" },
  { value: "supervisor", label: "Giám sát" },
  { value: "operator", label: "Vận hành" },
  { value: "cashier", label: "Thu ngân" },
  { value: "security", label: "Bảo vệ" },
  { value: "technician", label: "Kỹ thuật" },
];
const shifts: Array<{ value: StaffMember["shift"]; label: string }> = [
  { value: "morning", label: "Ca sáng" },
  { value: "afternoon", label: "Ca chiều" },
  { value: "night", label: "Ca đêm" },
];
const statuses: Array<{ value: StaffMember["status"]; label: string }> = [
  { value: "active", label: "Đang hoạt động" },
  { value: "inactive", label: "Ngừng hoạt động" },
  { value: "suspended", label: "Tạm ngưng hồ sơ" },
  { value: "on_leave", label: "Đang nghỉ" },
];

export function StaffProfileEditor({ staff }: { staff: StaffMember }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const queryClient = useQueryClient();
  const update = useUpdateStaff();
  const form = useForm<StaffProfileValues>({
    defaultValues: {
      name: staff.name,
      email: staff.email,
      phone: staff.phone,
      role: staff.role,
      shift: staff.shift,
      status: staff.status,
    },
  });

  useEffect(() => {
    if (!open) return;
    setError("");
    form.reset({
      name: staff.name,
      email: staff.email,
      phone: staff.phone,
      role: staff.role,
      shift: staff.shift,
      status: staff.status,
    });
  }, [form, open, staff]);

  const submit = form.handleSubmit(async (values) => {
    setError("");
    try {
      await update.mutateAsync({ id: staff.id, data: values });
      await queryClient.invalidateQueries({ queryKey: getListStaffQueryKey() });
      setOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không lưu được hồ sơ nhân sự.");
    }
  });

  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}
        data-testid={`button-edit-staff-${staff.id}`} aria-label={`Chỉnh sửa hồ sơ ${staff.name}`}>
        <Pencil className="h-3.5 w-3.5" />Sửa hồ sơ
      </Button>
      <Dialog open={open} onOpenChange={(nextOpen) => { if (!update.isPending) setOpen(nextOpen); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Chỉnh sửa hồ sơ nhân sự</DialogTitle>
            <DialogDescription>
              Cập nhật thông tin trong danh bạ nhân sự. Thao tác này không tạo hoặc khóa tài khoản đăng nhập.
            </DialogDescription>
          </DialogHeader>
          <Form {...form}>
            <form onSubmit={(event) => void submit(event)} className="grid gap-4 sm:grid-cols-2">
              <label className="grid gap-1 text-sm font-medium">Họ và tên
                <input required maxLength={160} {...form.register("name")} className="h-10 rounded-md border border-input bg-background px-3" data-testid="input-staff-name" />
              </label>
              <label className="grid gap-1 text-sm font-medium">Email
                <input required type="email" maxLength={254} {...form.register("email")} className="h-10 rounded-md border border-input bg-background px-3" data-testid="input-staff-email" />
              </label>
              <label className="grid gap-1 text-sm font-medium">Số điện thoại
                <input required maxLength={30} {...form.register("phone")} className="h-10 rounded-md border border-input bg-background px-3" data-testid="input-staff-phone" />
              </label>
              <label className="grid gap-1 text-sm font-medium">Vai trò nghiệp vụ
                <select {...form.register("role")} className="h-10 rounded-md border border-input bg-background px-3" data-testid="select-staff-role">
                  {roles.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select>
              </label>
              <label className="grid gap-1 text-sm font-medium">Ca làm việc
                <select {...form.register("shift")} className="h-10 rounded-md border border-input bg-background px-3" data-testid="select-staff-shift">
                  {shifts.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select>
              </label>
              <label className="grid gap-1 text-sm font-medium">Trạng thái hồ sơ
                <select {...form.register("status")} className="h-10 rounded-md border border-input bg-background px-3" data-testid="select-staff-profile-status">
                  {statuses.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select>
              </label>
              {error && <p role="alert" className="text-sm text-destructive sm:col-span-2">{error}</p>}
              <DialogFooter className="sm:col-span-2">
                <Button type="button" variant="outline" disabled={update.isPending} onClick={() => setOpen(false)}>Hủy</Button>
                <Button type="submit" disabled={update.isPending} data-testid="button-save-staff-profile">
                  <Save className="h-4 w-4" />{update.isPending ? "Đang lưu…" : "Lưu hồ sơ"}
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>
    </>
  );
}
