import {
  LayoutDashboard,
  BookOpen,
  DoorOpen,
  ScrollText,
  LineChart,
  Layers3,
  UserPlus,
} from 'lucide-react'
import type { NavSection } from './sidebar.types'
import type { Role } from '@/stores/authStore'

export function getMoocNavSections(roles: Role[] = ['student']): NavSection[] {
  const isTeacher = roles.includes('teacher')

  if (isTeacher) {
    return [
      {
        label: 'Giáo viên',
        items: [
          {
            label: 'Tổng quan',
            to: '/teacher/dashboard',
            icon: <LayoutDashboard size={16} />,
          },
          {
            label: 'Ngân hàng câu hỏi',
            to: '/teacher/question-banks',
            icon: <Layers3 size={16} />,
          },
          {
            label: 'Phòng thi',
            to: '/teacher/rooms',
            icon: <DoorOpen size={16} />,
          },
          {
            label: 'Đăng ký sinh viên',
            to: '/teacher/students/import',
            icon: <UserPlus size={16} />,
          },
          {
            label: 'Nhật ký hệ thống',
            to: '/teacher/logs',
            icon: <ScrollText size={16} />,
          },
        ],
      },
    ]
  }

  return [
    {
      label: 'Học sinh',
      items: [
        {
          label: 'Trang chủ',
          to: '/student/dashboard',
          icon: <LayoutDashboard size={16} />,
        },
        {
          label: 'Luyện tập',
          to: '/student/practice',
          icon: <BookOpen size={16} />,
        },
        {
          label: 'Lịch sử & Biểu đồ',
          to: '/student/history',
          icon: <LineChart size={16} />,
        },
      ],
    },
  ]
}

/** @deprecated dùng getMoocNavSections(roles) */
export function getSQBNavSections(): NavSection[] {
  return getMoocNavSections(['student'])
}

export function getNavSectionsForRoles(roles: Role[]): NavSection[] {
  return getMoocNavSections(roles)
}
