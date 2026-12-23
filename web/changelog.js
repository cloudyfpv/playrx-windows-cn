// What changed in each version that went to GitHub, newest first: the What's new page, and the note shown once after an
// update. Versions built in between are not listed: their changes are in the next one that goes to GitHub.
//
// The top entry is the version being worked on, with EVERYTHING since the last one on GitHub. While working: keep its v
// the same as VERSION, add each change to it, and rewrite or remove a line that a later change replaced, so it reads as
// one release. Before a commit: check it against the changes themselves (git log / git diff since the last version on
// GitHub), and add its version to SHIPPED in that same commit. The next change after it starts a new top entry.
// scripts/check-changelog.js (run by stage-win.sh and export-rx.js) refuses a list that does not keep to this.
//
// One change per line, in words a pilot understands:
//   ['new' | 'better' | 'fixed', 'text']                    both apps
//   ['new', 'text', 'rx']                                   Play RX only

// Someone else's code (or find) in a change: thank them in that change's own line, with a link to their GitHub profile,
// written [name](https://github.com/name). Only such links work here.

// The versions on GitHub, oldest first. The two apps do not always go out together: an entry only one of them has is
// shown as part of the other's next version.
export const SHIPPED = {
  rx: ['0.9.2.44', '0.9.2.55', '0.9.2.62', '0.9.2.80', '0.9.2.108', '0.9.3.01', '0.9.3.03', '0.9.3.43', '0.9.3.44', '0.9.3.45', '0.9.3.46', '0.9.3.47', '0.9.3.64', '0.9.3.65', '0.9.3.66', '0.9.3.74'],
};

export const LOG = [
  {v: '0.9.3.74', d: '2026-12-22', c: [
    ['new', '融合：使用网卡双天线的第二种方式。每根天线先分别降噪再合成，有助于弱信号以及墙面、地面反射。CPU 占用高于分集。可在实时画面页或“设置 → 接收机”中选择分集、融合或单天线。'],
    ['better', '模拟：弱信号下画面更稳定。噪点遮住行首时，会在应在的位置绘制，而不再跳动或丢失。感谢 [Auburn](https://github.com/Auburn) 编写该算法（fpvDROID），以及 [Uncle-Wade](https://github.com/Uncle-Wade) 将其引入 Play RX。'],
    ['better', '模拟：电脑处理不及、短暂丢失信号时，画面保持在原位而不再跳动。基于 [Uncle-Wade](https://github.com/Uncle-Wade) 的工作，感谢他。'],
    ['new', '模拟画面也支持录制信号：保存 3 秒双天线原始信号，帮助我们改进弱信号画质。'],
    ['better', '模拟：部分摄像机会让整幅画面亮度起伏。现在弱信号下画面能稳住，不再因此中断。'],
    ['better', '更新后的提示窗口更大，下方还可查看所有更早的更新。'],
  ]},
  {v: '0.9.3.66', d: '2026-12-22', c: [
    ['new', 'TP-Link Archer T3U Plus 与 T3U 网卡：网卡设置程序会安装其驱动，并按名称显示。'],
    ['fixed', '尚无画面时，OBS 页面会指向画面页。', 'rx'],
  ]},
  {v: '0.9.3.65', d: '2026-12-22', c: [
    ['fixed', '网卡不再于约 7 分钟后停止（日志中出现“stream keeps failing: deadline”）。原因是网卡上运行的程序版本过旧。感谢 [witw2](https://github.com/witw2) 找到问题。', 'rx'],
  ]},
  {v: '0.9.3.64', d: '2026-12-22', c: [
    ['new', '新手引导：全新安装时，通过简短步骤检查网卡、获取第一路画面（可自动查找飞行器频道）、调整画面，并展示 OBS 或 FPV Trackside 所需设置。每一步都可跳过。可随时从“设置 → 新手引导”打开。'],
    ['new', '录像：实时画面页的“录制”按钮带计时器，可把每路画面保存为 MP4 文件。按下前不会录制。文件夹、画质与磁盘上限在“设置 → 录像”中。', 'rx'],
    ['new', '录像与画面丢失：等待画面恢复（0 至 60 秒，默认 10 秒），随后保存片段并在顶栏提示，画面恢复后自动开始新片段。'],
    ['new', '设置 → 录像 → 录制无信号 / 雪花画面：画面无信号时也继续录制。'],
    ['new', '设置 → 画面 → 无信号时显示雪花：模拟画面无信号时显示接收机自身的雪花，如同飞行眼镜。'],
    ['new', '设置 → 画面 → 更清晰的画面：减少发往本机应用窗口和 OBS 的压缩。'],
    ['new', '设置 → 画面 → HDZero 画面修复：修复零散错误方块，不增加延迟。'],
    ['new', '自动识别 HDZero 1080p30 与 16:9 HDZero 摄像头。感谢 [Auburn](https://github.com/Auburn) 的解码器（fpvDROID）实现此功能。'],
    ['new', '当 Windows Update 给网卡装上 Wi-Fi 驱动时，每个页面都会显示警告。'],
    ['new', '更新内容：列出每个版本及其改动，更新后显示一次。可随时从侧边菜单或点击顶部版本号打开。'],
    ['better', 'HDZero：新解码器可补偿网卡自身滤波器、在弱信号下保持画面，并使用双天线（开启分集时）。错误方块大幅减少。该解码器来自 [Auburn](https://github.com/Auburn)（fpvDROID，基于 [gilankpam](https://github.com/gilankpam) 的作品），感谢他们。'],
    ['better', '模拟：网卡两根天线在合成前精确对齐。感谢 [Auburn](https://github.com/Auburn) 提供该算法（fpvDROID）。'],
    ['better', '16:9 摄像头保留画面每一行，且在弱信号或丢信号时仍保持 16:9。'],
    ['better', '“网卡与扫描”新增 Windows 更新后网卡失效的分步指南：检查驱动、删除错误驱动、重新设置网卡。每条命令都有复制按钮。'],
    ['better', '实时画面上的标签在明亮或噪点较多的画面上更易阅读。'],
    ['fixed', '设为 HDZero 的画面在接管空闲网卡时可能退回模拟模式。'],
  ]},
  {v: '0.9.3.47', d: '2026-12-06', c: [
    ['fixed', 'HDZero 720p60 不再闪烁噪点帧（Nano 90 上可见）。'],
  ]},
  {v: '0.9.3.46', d: '2026-12-06', c: [
    ['new', 'HDZero 540p60（窄带）。应用会自动识别该模式。'],
  ]},
  {v: '0.9.3.45', d: '2026-12-06', c: [
    ['new', 'HDZero 90 fps，例如 Nano 90。'],
  ]},
  {v: '0.9.3.44', d: '2026-12-05', c: [
    ['new', 'HDZero 画面支持录制信号：保存 1 秒原始射频信号，帮助适配新的 HDZero 模式。'],
  ]},
  {v: '0.9.3.43', d: '2026-12-04', c: [
    ['new', '顶栏新增 OBS 开 / 关：不推流时清空 OBS 来源并停止视频。'],
    ['new', '日志页按画面显示 CPU 时间开销分布。'],
    ['new', 'HDZero：把画面的“制式”设为 HDZero 即可接收竞速频段的 HDZero 图传。感谢 [gilankpam](https://github.com/gilankpam) 提供解码器（kepyur）。'],
    ['new', '16:9 模拟摄像头：每路画面的“画面比例”可选自动、4:3 或 16:9。自动模式跟随摄像头自身的宽屏信号。'],
    ['new', '16:9 摄像头可铺满 FPV Trackside 视频流和低延迟窗口。'],
    ['better', '每路画面独立成卡片，小窗口下也不会被裁切。', 'rx'],
    ['better', '设置：所有控件单列排布，窄窗口下各分区变为顶部标签页。'],
    ['better', 'OBS 页面与画面卡片已对齐。', 'rx'],
    ['better', '降低电脑负担：画面压缩更快，且不再向隐藏页面发送视频。'],
    ['better', '16:9 摄像头在实时画面页获得 16:9 图块。'],
    ['better', '实时画面图块上的飞手名字不再带暗色阴影底框。'],
  ]},
  {v: '0.9.3.06', d: '2026-11-29', c: [
  ]},
  {v: '0.9.3.03', d: '2026-11-29', c: [
    ['better', '引导中针对 Intel N100 等性能较弱的电脑给出建议。'],
  ]},
  {v: '0.9.3.01', d: '2026-11-29', c: [
    ['new', 'Linux：应用拥有独立桌面窗口，并在应用程序菜单中有入口。'],
    ['new', '设置 → 接收机 → 多核分摊解码，适合性能较弱的电脑。'],
    ['better', '所有用户的解码速度提升约 14%，画面不变。'],
    ['fixed', '画面恢复干净：自 0.9.2.108 起，网卡接收的带宽是视频所需的两倍，导致颗粒和彩色噪点。'],
  ]},
  {v: '0.9.2.108', d: '2026-11-26', c: [
    ['new', '实时画面页新增 HD 按钮：静止部分收敛更稳定，距离边缘时噪点更少。'],
    ['new', '设置 → 画面 → 清晰 OSD：屏幕文字更清晰，无彩色镶边且不增加延迟。'],
    ['new', 'USB 3 恢复（设置 → 接收机）：USB 链路锁死的网卡可原地恢复，无需重启视频流。感谢 [Auburn](https://github.com/Auburn) 找到修复方法。'],
    ['new', 'USB 检测（设置 → 接收机）：监测每块网卡 20 秒的视频流，生成可复制的报告。'],
  ]},
  {v: '0.9.2.80', d: '2026-11-23', c: [
    ['new', 'Play RX 支持 macOS（Apple 芯片）与 Linux。', 'rx'],
    ['better', '移除最后的遗留录像设置：Play RX 仅显示实时视频。', 'rx'],
  ]},
  {v: '0.9.2.79', d: '2026-11-23', c: [
  ]},
  {v: '0.9.2.78', d: '2026-11-23', c: [
    ['new', '低延迟模式（Windows）：在独立窗口中显示一路画面，每行到达即绘制，显示延迟读数，并可暂停其他画面。'],
    ['better', '更新后 OBS 来源会自动重新加载。'],
    ['fixed', '保存时断电不再导致设置被清空。'],
    ['fixed', '安全：网络中的其他设备只能访问应用自身页面。'],
  ]},
  {v: '0.9.2.62', d: '2026-11-19', c: [
    ['new', '实时画面页：可在图块上直接改频道、使用“+ 观看频道”，每路画面都有全屏按钮。感谢 Tinkerfox 与 Auburn 的建议。'],
    ['better', '全屏：画面居中排列，不足一行的最后一行也居中。'],
    ['better', '仍有画面但较弱时显示“信号弱”，而非“无信号”。'],
    ['fixed', 'Mac：以 USB 2 启动的网卡会切换到 USB 3。'],
    ['fixed', 'Mac：移除及所有“确定要…吗？”确认对话框均可正常使用。'],
    ['fixed', '多路画面全屏时显示空白灰屏的问题已修复。'],
    ['fixed', '重新插拔后降为 USB 2 的网卡会重新切换到 USB 3。'],
  ]},
  {v: '0.9.2.55', d: '2026-11-18', c: [
    ['better', '画面节点：主电脑设置的增益作用于节点网卡。'],
    ['better', 'Windows：网卡启动时间从约 47 秒缩短到约 11 秒。'],
    ['better', '网卡迟到的数据块将被跳过，而不再重启整条视频流。'],
    ['fixed', '画面节点现在出现在视频来源列表中。'],
    ['fixed', '安装程序会在专用网络中允许手机和画面节点通过 Windows 防火墙。'],
  ]},
  {v: '0.9.2.44', d: '2026-11-18', c: [
    ['new', 'Play RX 首个公开版本。', 'rx'],
    ['new', '侧边菜单新增 Discord 链接。'],
  ]},
  {v: '0.9.2.42', d: '2026-11-18', c: [
    ['new', '窗口标题和顶栏显示版本号。'],
    ['new', '（Windows）可使用 USB 视频接收机或采集卡作为画面来源。'],
    ['new', '画面节点：使用网络中另一台电脑的网卡。'],
    ['better', '实时画面更换了新图标。', 'rx'],
    ['fixed', '移除画面后立即生效显示。', 'rx'],
    ['fixed', 'Mac：恢复包含 FPV Trackside 视频流的构建。'],
  ]},
  {v: '0.9.2', d: '2026-11-16', c: [
    ['new', 'FPV Trackside：每路画面作为独立视频流。'],
    ['new', '（Windows）每路画面可作为摄像头供 Discord、OBS 等软件使用。'],
  ]},
  {v: '0.9.1', d: '2026-11-16', c: [
    ['new', '通过 RTL8812BU USB 无线网卡接收 5.8 GHz 模拟图传，每块网卡一路画面，可在应用和 OBS 中显示。基于 [gilankpam](https://github.com/gilankpam)（kepyur，视频解码）、[snokvist](https://github.com/snokvist)（wifi-sdr，网卡原始采样）和 [OpenIPC](https://github.com/OpenIPC)（devourer，网卡驱动）的工作，谨致谢意。'],
  ]},
];

const parts = v => String(v || '').split('.').map(Number);
// < 0, 0, > 0: is version a older than, the same as or newer than b
export const cmpVer = (a, b) => {
  const x = parts(a), y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d;
  }
  return 0;
};

// What this app's What's new shows ('league' or 'rx'), newest first: its versions on GitHub and the one being worked on,
// each with every change since the one before, new things first. The first version of all has only what was new.
const KINDS = ['new', 'better', 'fixed'];
export const logFor = app => {
  const mine = [...SHIPPED[app]];
  if (cmpVer(LOG[0].v, mine[mine.length - 1]) > 0) mine.push(LOG[0].v);
  return mine.map((v, i) => {
    const part = LOG.filter(e => cmpVer(e.v, v) <= 0 && (!i || cmpVer(e.v, mine[i - 1]) > 0)).reverse();
    const c = part.flatMap(e => e.c).filter(x => (!x[2] || x[2] === app) && (i || x[0] === 'new'));
    return {v, d: part.length ? part[part.length - 1].d : '', c: KINDS.flatMap(k => c.filter(x => x[0] === k))};
  }).filter(e => e.c.length).reverse();
};
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       