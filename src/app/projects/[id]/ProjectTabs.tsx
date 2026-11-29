"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { IconCapture, IconChanges, IconChart, IconCircleCheck, IconInbox, IconMap, IconPencil, IconTicket, IconUsers } from "@/components/Icons";

export function ProjectTabs({
  projectId,
  isAdmin,
}: {
  projectId: number;
  isAdmin: boolean;
}) {
  const pathname = usePathname();
  const base = `/projects/${projectId}`;
  const tabs = [
    {
      href: `${base}/work`,
      label: "工作",
      icon: <IconInbox size={15} />,
      match: (p: string) => p.startsWith(`${base}/work`),
    },
    {
      href: `${base}/bugs`,
      label: "报障",
      icon: <IconTicket size={15} />,
      match: (p: string) => p.startsWith(`${base}/bugs`),
    },
    {
      href: `${base}/tests`,
      label: "测试",
      icon: <IconCircleCheck size={15} />,
      match: (p: string) => p.startsWith(`${base}/tests`),
    },
    {
      href: `${base}/captures`,
      label: "走查",
      icon: <IconCapture size={15} />,
      match: (p: string) => p.startsWith(`${base}/captures`),
    },
    {
      href: `${base}/summary`,
      label: "汇总",
      icon: <IconChart size={15} />,
      match: (p: string) => p.startsWith(`${base}/summary`),
    },
    {
      href: `${base}/map`,
      label: "地图",
      icon: <IconMap size={15} />,
      match: (p: string) => p.startsWith(`${base}/map`),
    },
    {
      href: `${base}/handbook`,
      label: "手册",
      icon: <IconPencil size={15} />,
      match: (p: string) => p.startsWith(`${base}/handbook`),
    },
    ...(isAdmin
      ? [
          {
            href: `${base}/members`,
            label: "成员",
            icon: <IconUsers size={15} />,
            match: (p: string) => p.startsWith(`${base}/members`),
          },
        ]
      : []),
    {
      href: `${base}/changes`,
      label: "变更",
      icon: <IconChanges size={15} />,
      match: (p: string) => p.startsWith(`${base}/changes`),
    },
  ];

  return (
    <nav className="bb-tabs" aria-label="项目分区">
      {tabs.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          className="bb-tab"
          aria-current={t.match(pathname) ? "page" : undefined}
        >
          <span className="bb-tab-icon" aria-hidden>
            {t.icon}
          </span>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
