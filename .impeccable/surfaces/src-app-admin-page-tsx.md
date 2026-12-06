---
version: 1
slug: "src-app-admin-page-tsx"
primary_target: "src/app/admin/page.tsx"
related_targets: []
---

## Scope

管理后台「用户」卡片内的分段。访客是账号管理员，在桌面内网把角色和权限对上。模式：Operate。

## Audience

管理员打开用户分区，要新建角色、逐条勾选权限，并把角色赋给账号。用户、管理员、超级管理员三个系统角色只读。

## Direction contract

THESIS: 角色权限是一本账：先点一个角色，再逐行勾权限。拒绝权限矩阵，也拒绝再做一排黑色胶囊导航。
OWN-WORLD: 内网账本。IBM Plex，墨色与纸色，强调色只用于当前分段的下划线、主按钮和勾选框。系统角色旁边是「系统」二字，不用状态色。
STORY: 管理员在「用户」旁点开「角色权限」，看见三个锁住的角色和自己建的角色，点中一个，读每一条权限的名称和说明，自定义角色勾完再保存，然后回到「用户」把这个角色赋给人。
FIRST VIEWPORT: 卡片顶上是两个文字分段，「用户」和「角色权限」，当前项是墨色加强调色下划线。下面左右分栏：左栏角色名单，三个默认角色右侧写「系统」，名单底部是「新建角色」；右栏是选中角色的名称、一行锁定或在用说明，然后「账号」「报障」两组通栏，每行是勾选框、权限名称、说明。只有勾选和已保存不一致时，右栏顶部才出现「保存」。
FORM: seed: none (pinned) 「用户一个tab，再加一个角色权限的tab」「权限要一条一条的，前面勾选」「每个权限要有权限名称和它对应的描述」「系统默认的角色是三个，这三个不能修改」
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
