export type User = {
  id: string;
  employeeId: string | null;
  employeeCode?: string | null;
  designation?: string | null;
  phone?: string | null;
  joinedOn?: string | null;
  profileImageUrl?: string | null;
  email: string;
  fullName: string;
  role: "admin" | "employee";
  mustChangePassword: boolean;
  canOperateAttendance?: boolean;
};
export type Row = Record<string, any>;
