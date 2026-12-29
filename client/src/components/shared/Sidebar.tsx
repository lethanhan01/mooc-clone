/**
 * @file Sidebar.tsx
 * @description Thanh điều hướng bên trái (chủ yếu dùng cho layout giáo viên) kèm helper
 * `getMoocNavSections` dùng chung cả cho `StudentTaskbar`.
 *
 * Cơ chế tương tác:
 * - Trên desktop (`md+`): mặc định thu gọn `w-16` (chỉ hiện icon); khi rê chuột vào (`onMouseEnter`)
 *   lập tức mở rộng `w-60` để hiện nhãn; khi rời chuột (`onMouseLeave`) chờ trễ `180ms` qua
 *   `closeTimerRef` rồi mới thu gọn để tránh nhấp nháy lúc chuột lướt qua mép thanh.
 * - Trên mobile: ẩn sang trái (`-translate-x-full`) và trượt vào khi `isMobileOpen = true`;
 *   tự động gọi `onCloseMobile()` mỗi khi URL `pathname` thay đổi.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { useLocation, NavLink } from "react-router-dom";
import {
  Award,
  BookOpen,
  DoorOpen,
  Flag,
  GraduationCap,
  History,
  Layers3,
  LayoutDashboard,
  Table2,
  UserPlus,
} from "lucide-react";
import { useAuthStore, getHomePathForRoles, type Role } from "@/store";

/** Một mục liên kết đơn trong thanh điều hướng. */
export interface NavItem {
  label: string;
  to: string;
  icon: ReactNode;
}
/** Một nhóm mục điều hướng có thể có tiêu đề phân vùng (`label`). */
export interface NavSection {
  label?: string;
  items: NavItem[];
}

/**
 * Sinh cấu trúc menu điều hướng dựa trên vai trò hiện tại của người dùng.
 * Được tái sử dụng bởi cả `Sidebar` (giáo viên) và `StudentTaskbar` (học sinh).
 *
 * @param roles Mảng vai trò người dùng; mặc định `['student']`.
 * @returns Danh sách `NavSection` tương ứng quyền giáo viên (4 mục) hoặc học sinh (2 mục).
 */
export function getMoocNavSections(roles: Role[] = ["student"]): NavSection[] {
  if (roles.includes("teacher")) {
    return [
      {
        label: "Giáo viên",
        items: [
          {
            label: "Kỳ học & Môn học",
            to: "/teacher/academic",
            icon: <BookOpen size={16} />,
          },
          {
            label: "Ngân hàng câu hỏi",
            to: "/teacher/question-banks",
            icon: <Layers3 size={16} />,
          },
          {
            label: "Phòng thi",
            to: "/teacher/rooms",
            icon: <DoorOpen size={16} />,
          },
          {
            label: "Đăng ký sinh viên",
            to: "/teacher/students/import",
            icon: <UserPlus size={16} />,
          },
          {
            label: "Bảng điểm tổng hợp",
            to: "/teacher/scores",
            icon: <Table2 size={16} />,
          },
          {
            label: "Bảng vinh danh",
            to: "/teacher/honor-roll",
            icon: <Award size={16} />,
          },
          {
            label: "Báo cáo của sinh viên",
            to: "/teacher/reports",
            icon: <Flag size={16} />,
          },
        ],
      },
    ];
  }
  return [
    {
      label: "Học sinh",
      items: [
        {
          label: "Trang chủ",
          to: "/student/dashboard",
          icon: <LayoutDashboard size={16} />,
        },
        {
          label: "Lịch sử làm bài",
          to: "/student/history",
          icon: <History size={16} />,
        },
        {
          label: "Bảng điểm",
          to: "/student/scores",
          icon: <Table2 size={16} />,
        },
        {
          label: "Bảng vinh danh",
          to: "/student/honor-roll",
          icon: <Award size={16} />,
        },
        { label: "Báo cáo", to: "/student/reports", icon: <Flag size={16} /> },
      ],
    },
  ];
}

/**
 * Component thanh điều hướng cố định bên trái màn hình với chế độ thu gọn/mở rộng khi hover
 * và ngăn kéo (drawer) trượt trên mobile.
 *
 * Side-effect:
 * - Tự đóng drawer mobile khi đường dẫn `pathname` thay đổi.
 * - Dọn timeout `closeTimerRef` khi unmount để tránh gọi `onExpandedChange` sau khi component đã hủy.
 *
 * @param props.isMobileOpen Trạng thái mở drawer trên màn hình nhỏ (`< md`); mặc định `false`.
 * @param props.onCloseMobile Callback đóng drawer mobile.
 * @param props.expanded Trạng thái đang mở rộng `w-60` hay thu gọn `w-16` trên desktop; mặc định `false`.
 * @param props.onExpandedChange Callback cập nhật trạng thái mở rộng lên layout cha khi hover vào/ra.
 * @returns JSX thẻ `<aside>` chứa logo và danh sách `NavLink`.
 */
export function Sidebar({
  isMobileOpen = false,
  onCloseMobile,
  expanded = false,
  onExpandedChange,
}: Readonly<{
  isMobileOpen?: boolean;
  onCloseMobile?: () => void;
  expanded?: boolean;
  onExpandedChange?: (e: boolean) => void;
}>) {
  // Giữ handle của bộ hẹn giờ 180ms khi rời chuột để có thể hủy ngay nếu chuột quay lại sidebar
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { pathname } = useLocation();
  const roles = useAuthStore((s) => s.user?.roles ?? (["student"] as Role[]));

  // Mỗi lần điều hướng sang trang mới, tự động thu drawer trên thiết bị di động
  useEffect(() => {
    onCloseMobile?.();
  }, [pathname, onCloseMobile]);
  // Dọn timer tồn đọng khi component unmount để tránh memory leak / state update trên component đã gỡ
  useEffect(
    () => () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    },
    [],
  );

  const sections = getMoocNavSections(roles);
  const homePath = getHomePathForRoles(roles);
  // Chỉ hiện nhãn chữ khi sidebar đang mở rộng trên desktop hoặc đang mở drawer trên mobile
  const showLabels = expanded || isMobileOpen;

  return (
    <aside
      className={`rogym-sidebar fixed top-0 left-0 z-40 flex h-full flex-col border-r border-line-subtle transition-[width] duration-200 ease-out ${showLabels ? "is-expanded w-60" : "w-16"} ${isMobileOpen ? "is-mobile-open translate-x-0" : "-translate-x-full md:translate-x-0"}`}
      // Rê chuột vào: hủy bộ đếm thu gọn (nếu có) và mở rộng ngay lập tức
      onMouseEnter={() => {
        if (closeTimerRef.current) {
          clearTimeout(closeTimerRef.current);
          closeTimerRef.current = null;
        }
        onExpandedChange?.(true);
      }}
      // Rời chuột ra: trễ 180ms rồi mới thu gọn để chuyển động mượt, tránh giật UI
      onMouseLeave={() => {
        closeTimerRef.current = setTimeout(
          () => onExpandedChange?.(false),
          180,
        );
      }}
      aria-label="Thanh điều hướng chính"
    >
      {/* Khu vực logo và tên ứng dụng bấm về trang chủ đúng vai trò */}
      <div
        className={`rogym-sidebar__logo flex h-12 shrink-0 items-center border-b border-line-subtle ${showLabels ? "gap-2.5 px-3" : "justify-center px-0"}`}
      >
        <NavLink to={homePath} className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-action-accent font-bold text-text-inverse">
            <GraduationCap size={18} />
          </div>
          {showLabels && (
            <div className="min-w-0 truncate">
              <span className="block text-sm font-bold leading-tight tracking-tight text-text-primary">
                MOOC Clone
              </span>
              <span className="block text-[10px] leading-tight text-text-muted">
                Cổng thi trực tuyến
              </span>
            </div>
          )}
        </NavLink>
      </div>
      {/* Vùng cuộn độc lập chứa các nhóm liên kết điều hướng */}
      <div
        className={`flex-1 overflow-y-auto py-2 ${showLabels ? "px-1.5" : "px-1"}`}
      >
        <nav className="flex flex-col gap-0.5 px-0.5">
          {sections.map((sec, si) => (
            <div
              key={sec.label ?? si}
              className={
                si > 0 ? "mt-1.5 border-t border-line-subtle pt-1.5" : ""
              }
            >
              {sec.label && (
                <div className="rogym-sidebar__section-label">{sec.label}</div>
              )}
              <div className="flex flex-col gap-0.5">
                {sec.items.map((item) => (
                  /* Khi thu gọn (ẩn nhãn), gắn thuộc tính title để vẫn xem được tooltip tên mục khi hover */
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end
                    title={!showLabels ? item.label : undefined}
                    className={({ isActive }) =>
                      `rogym-sidebar__nav-link flex items-center rounded-md py-1.5 text-[13px] font-medium ${showLabels ? "gap-2 px-2.5" : "justify-center px-0"} ${isActive ? "bg-action-accent-soft text-action-accent font-semibold" : "text-fg-secondary hover:bg-surface-hover hover:text-fg-primary"}`
                    }
                  >
                    <span className="relative shrink-0 [&_svg]:size-4">
                      {item.icon}
                    </span>
                    {showLabels && (
                      <span className="rogym-sidebar__label flex-1">
                        {item.label}
                      </span>
                    )}
                  </NavLink>
                ))}
              </div>
            </div>
          ))}
        </nav>
      </div>
    </aside>
  );
}
