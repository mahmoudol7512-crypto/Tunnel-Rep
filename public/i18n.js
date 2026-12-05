'use strict';

/*
 * Panel internationalization.
 *
 * The panel ships with English and Persian. Persian is the default and flips
 * the document to RTL; the choice is persisted in localStorage and restored
 * before the first paint by the small inline script in the HTML pages.
 *
 * Strings are keyed so both languages always define the same set; missing
 * translations fall back to English, then to the key itself.
 */
(function () {
  const STORAGE_KEY = 'tw_lang';
  const DEFAULT_LANG = 'fa';
  const SUPPORTED = ['en', 'fa'];

  const messages = {
    en: {
      'meta.title.index': 'TunnelWorks · WireGuard panel',
      'meta.title.login': 'Sign in · TunnelWorks',
      'login.password': 'Admin password',
      'login.submit': 'Unlock panel',
      'login.hint': 'Sessions last 12 hours. Set or reset the password on the server with <code>npm run init</code> or <code>node dist/cli.js password &lt;new&gt;</code>.',
      'brand.sub.panel': 'WireGuard panel',
      'brand.sub.login': 'WireGuard control panel',
      'lang.switch': 'فارسی',
      'nav.overview': 'Overview',
      'nav.peers': 'Peers',
      'nav.server': 'Server',
      'nav.activity': 'Activity',
      'nav.settings': 'Settings',
      'logout': 'Sign out',

      'overview.title': 'Overview',
      'overview.desc': 'Live state of the tunnel, its peers and traffic.',
      'overview.refresh': 'Refresh',
      'overview.apply': 'Push config',
      'overview.interface': 'Interface',
      'overview.serverIdentity': 'Server identity',
      'overview.recentPeers': 'Recently active peers',
      'overview.recentHint': 'handshake in the last 3 minutes',
      'overview.peersOnline': 'Peers online',
      'overview.traffic': 'Traffic (total)',
      'overview.listeningOn': 'Listening on',
      'overview.publicKey': 'Public key',
      'overview.ipv4': 'IPv4',
      'overview.ipv6': 'IPv6',
      'overview.dns': 'DNS',
      'overview.mtu': 'MTU',
      'overview.nat': 'NAT device',
      'overview.configFile': 'Config file',
      'overview.uptime': 'Panel uptime',
      'overview.status.rendered': 'rendered',
      'overview.status.up': 'up',
      'overview.status.down': 'down',
      'overview.endpointNotSet': 'endpoint not set',
      'overview.active': 'active',
      'overview.disabled': 'disabled',
      'overview.expired': 'expired',

      'peers.title': 'Peers',
      'peers.desc': 'Devices allowed to use the tunnel. Each peer gets its own keys and addresses.',
      'peers.search': 'Filter by name or address',
      'peers.add': 'New peer',
      'peers.th.peer': 'Peer',
      'peers.th.addresses': 'Addresses',
      'peers.th.status': 'Status',
      'peers.th.handshake': 'Last handshake',
      'peers.th.traffic': 'Traffic',
      'peers.th.actions': 'Actions',
      'peers.empty.filtered': 'No peer matches that filter.',
      'peers.empty.none': 'No peers yet — create your first device.',
      'peers.status.disabled': 'disabled',
      'peers.status.expired': 'expired',
      'peers.status.online': 'online',
      'peers.status.idle': 'idle',
      'peers.pskTitle': 'preshared key enabled',
      'peers.action.config': 'Config',
      'peers.action.handout': 'Handout',
      'peers.action.disable': 'Disable',
      'peers.action.enable': 'Enable',
      'peers.action.rotate': 'Rotate',
      'peers.action.delete': 'Delete',

      'server.title': 'Server',
      'server.desc': 'Interface addressing, endpoint and the generated WireGuard config.',
      'server.preview': 'Preview config',
      'server.rotate': 'Rotate keys',
      'server.apply': 'Push config',
      'server.transport.title': 'Transport',
      'server.transport.label': 'How clients reach this server',
      'server.transport.opt.direct': 'UDP direct — stock WireGuard',
      'server.transport.opt.amneziawg': 'AmneziaWG — obfuscated UDP (hides the WireGuard fingerprint)',
      'server.transport.opt.wss': 'WSS / TCP 443 — WireGuard inside wstunnel TLS',
      'server.transport.host': 'Public hostname (TLS certificate)',
      'server.transport.hostHelp': 'May be a CDN-proxied domain. Must match the certificate.',
      'server.transport.port': 'Public TCP port',
      'server.transport.path': 'Secret upgrade path',
      'server.transport.pathPlaceholder': 'generated on save',
      'server.transport.pathHelp': 'Shared with wstunnel and the nginx location. Acts as a client secret.',
      'server.transport.local': 'Client-side local UDP port',
      'server.transport.localHelp': "WireGuard's endpoint becomes <code>127.0.0.1:this</code>.",
      'server.transport.tls': 'Use TLS (wss://) — keep this on',
      'server.transport.regenerate': 'Regenerate obfuscation set',
      'server.transport.regenerateHelp': 'All values must match on the client; a reused set is easier to fingerprint.',
      'server.transport.save': 'Save transport',
      'server.transport.plan': 'Server setup…',
      'server.if.title': 'Interface settings',
      'server.if.hint': 'Applies to every peer below unless overridden',
      'server.if.endpoint': 'Public endpoint (IP or hostname)',
      'server.if.endpointHelp': 'Clients connect here. Fill it in before handing out configs.',
      'server.if.port': 'Listen port (UDP)',
      'server.if.v4': 'IPv4 address / CIDR',
      'server.if.v6': 'IPv6 address / CIDR',
      'server.if.dns': 'DNS for clients',
      'server.if.mtu': 'MTU',
      'server.if.wan': 'WAN interface (NAT)',
      'server.if.allowed': 'Client AllowedIPs',
      'server.if.allowedHelp': 'Use <code>10.8.0.0/24</code> only for a split tunnel.',
      'server.if.keepalive': 'Client keepalive (s)',
      'server.if.save': 'Save interface',
      'server.key.title': 'Server public key',
      'server.key.hint': 'share nothing else from this page',
      'server.key.public': 'Public key',
      'server.key.private': 'Private key',
      'server.key.privateValue': 'stored on the server, never shown by the API',
      'server.key.created': 'Created',

      'activity.title': 'Activity',
      'activity.desc': 'Every change made through the panel or the CLI.',
      'activity.refresh': 'Refresh',
      'activity.th.when': 'When',
      'activity.th.action': 'Action',
      'activity.th.detail': 'Detail',
      'activity.th.source': 'Source',
      'activity.empty': 'No activity recorded yet.',

      'settings.title': 'Settings',
      'settings.desc': 'Admin access, backups and monitoring.',
      'settings.password.title': 'Change password',
      'settings.password.current': 'Current password',
      'settings.password.next': 'New password (10+ characters)',
      'settings.password.update': 'Update password',
      'settings.backup.title': 'Backup',
      'settings.backup.hint': 'peers and server settings, no traffic history',
      'settings.backup.download': 'Download JSON',
      'settings.backup.restore': 'Restore from file…',
      'settings.backup.restoreHelp': 'Restoring merges peers: existing public keys are skipped.',
      'settings.monitoring.title': 'Monitoring',
      'settings.metrics.url': 'Metrics URL',
      'settings.metrics.format': 'Format',
      'settings.metrics.formatValue': 'Prometheus text exposition',
      'settings.metrics.auth': 'Auth',
      'settings.metrics.authValue': 'set TW_METRICS_TOKEN to require Authorization: Bearer &lt;token&gt;',
      'settings.metrics.mode': 'Panel mode',

      'peer.modal.new': 'New peer',
      'peer.modal.edit': 'Edit {name}',
      'peer.modal.name': 'Name',
      'peer.modal.email': 'Email (optional)',
      'peer.modal.expires': 'Expires on (optional)',
      'peer.modal.dns': 'DNS override',
      'peer.modal.dnsPlaceholder': 'inherit from server',
      'peer.modal.mtuPlaceholder': 'inherit',
      'peer.modal.mtu': 'MTU override',
      'peer.modal.allowed': 'AllowedIPs',
      'peer.modal.psk': 'Use a preshared key (recommended)',
      'peer.modal.notes': 'Notes',
      'peer.modal.cancel': 'Cancel',
      'peer.modal.create': 'Create peer',
      'peer.modal.save': 'Save changes',
      'peer.modal.notesPlaceholder': 'Internal notes about this device',

      'config.title': '{name} — WireGuard config',
      'config.alt': 'WireGuard QR code',
      'config.hint': 'On mobile: open the WireGuard app → <strong>+</strong> → scan this code. Desktop: download the <code>.conf</code> file and import it.',
      'config.transportNote': 'WSS transport is active: this endpoint is <code>127.0.0.1</code> on purpose. Start wstunnel on this device first — see <strong>Peers → Handout</strong> for the exact command.',
      'config.copy': 'Copy',

      'confirm.title': 'Are you sure?',
      'confirm.cancel': 'Cancel',
      'confirm.yes': 'Confirm',

      'common.close': 'Close',
      'common.download': 'Download .conf',

      'js.notSignedIn': 'Not signed in',
      'js.requestFailed': 'Request failed ({status})',
      'js.never': 'never',
      'js.secondsAgo': '{n}s ago',
      'js.minutesAgo': '{n}m ago',
      'js.hoursAgo': '{n}h ago',
      'js.daysAgo': '{n}d ago',
      'js.refreshed': 'Refreshed',
      'js.dryBanner': 'Dry mode: peers and configs are managed normally, but nothing is loaded into the kernel. Start the panel with <code>TW_MODE=live</code> on the VPN host to activate the tunnel.',
      'js.missingTools': 'WireGuard tools are missing or unusable: {error}. Install <code>wireguard-tools</code> and try again.',
      'js.noEndpoint': 'No public endpoint set yet. Add it under <strong>Server</strong> so generated client configs point at the right host.',
      'js.wssBanner': 'WSS transport: WireGuard travels inside wstunnel over TCP 443, not raw UDP. Clients must run wstunnel while connected — hand each peer its handout under <strong>Peers</strong>.',
      'js.awgBanner': 'AmneziaWG transport: obfuscation parameters are part of every config. Clients need an AmneziaWG build, and the panel drives <code>awg</code> / <code>awg-quick</code>.',
      'js.rendered': 'Rendered',
      'js.applied': 'Applied',
      'js.appliedPeers': '{label} · {count} peer(s)',
      'js.dryPreview': 'dry mode preview',
      'js.noPeersOverview': 'No peers yet. Create one under <strong>Peers</strong>.',
      'js.couldNotLoadHandout': 'Could not load the handout',
      'js.peerDisabled': '{name} disabled',
      'js.peerEnabled': '{name} enabled',
      'js.rotatePeerTitle': 'Rotate keys?',
      'js.rotatePeerText': 'A new key pair is generated for {name}. The device must import its config again.',
      'js.keysRotated': 'Keys rotated — hand out the new config',
      'js.deletePeerTitle': 'Delete peer?',
      'js.deletePeerText': '{name} loses access immediately after the next config push.',
      'js.peerDeleted': 'Peer deleted',
      'js.peerUpdated': 'Peer updated',
      'js.peerCreated': 'Peer created',
      'js.couldNotLoadConfig': 'Could not load config',
      'js.configCopied': 'Config copied',
      'js.clipboardBlocked': 'Clipboard blocked by the browser',
      'js.savedPush': 'Saved. Push the config to apply.',
      'js.interfaceSaved': 'Interface saved',
      'js.transportSaved': 'Transport saved',
      'js.obfuscationGenerated': 'New obfuscation set generated',
      'js.transportNotes': 'Transport notes…',
      'js.serverSetup': 'Server setup…',
      'js.serverSetupTitle': 'Server setup — {label}',
      'js.generatedConfig': 'Generated server config',
      'js.rotateServerTitle': 'Rotate server keys?',
      'js.rotateServerText': 'Every existing client config stops working. Create fresh configs for all peers afterwards.',
      'js.serverKeysRotated': 'Server keys rotated — re-issue peer configs',
      'js.handoutTitle': '{name} — client handout',
      'js.passwordShort': 'New password must be at least 10 characters',
      'js.passwordUpdated': 'Password updated — sign in again',
      'js.restored': 'Restored {n} peer(s)',
      'js.loginChecking': 'Checking…',
      'js.loginFailed': 'Sign-in failed',
      'js.loginUnreachable': 'Cannot reach the panel: {message}',

      'transport.hint.direct': 'UDP direct',
      'transport.hint.amneziawg': 'AmneziaWG (UDP)',
      'transport.hint.wss': 'WSS / TCP 443',
      'transport.label.direct': 'UDP direct',
      'transport.label.amneziawg': 'AmneziaWG',
      'transport.label.wss': 'WSS / wstunnel',
      'transport.desc.direct': 'Stock WireGuard over UDP. Fastest, but ISPs that drop UDP or fingerprint the WireGuard handshake will block it.',
      'transport.desc.amneziawg': 'AmneziaWG keeps UDP but randomizes handshake headers and packet padding. Use it when UDP works but plain WireGuard is detected.',
      'transport.desc.wss': 'WireGuard inside wstunnel over WebSocket + TLS on TCP 443. Use it when UDP is blocked entirely; traffic looks like ordinary HTTPS.'
    },

    fa: {
      'meta.title.index': 'TunnelWorks · پنل WireGuard',
      'meta.title.login': 'ورود · TunnelWorks',
      'login.password': 'رمز مدیر',
      'login.submit': 'ورود به پنل',
      'login.hint': 'نشست‌ها ۱۲ ساعت دوام دارند. رمز را روی سرور با <code>npm run init</code> یا <code>node dist/cli.js password &lt;new&gt;</code> تنظیم یا بازنشانی کنید.',
      'brand.sub.panel': 'پنل WireGuard',
      'brand.sub.login': 'پنل مدیریت WireGuard',
      'lang.switch': 'English',
      'nav.overview': 'نمای کلی',
      'nav.peers': 'کاربران',
      'nav.server': 'سرور',
      'nav.activity': 'فعالیت‌ها',
      'nav.settings': 'تنظیمات',
      'logout': 'خروج',

      'overview.title': 'نمای کلی',
      'overview.desc': 'وضعیت زندهٔ تونل، کاربران و ترافیک.',
      'overview.refresh': 'به‌روزرسانی',
      'overview.apply': 'اعمال کانفیگ',
      'overview.interface': 'اینترفیس',
      'overview.serverIdentity': 'شناسهٔ سرور',
      'overview.recentPeers': 'کاربران فعال اخیر',
      'overview.recentHint': 'دست‌دادن در ۳ دقیقهٔ گذشته',
      'overview.peersOnline': 'کاربران آنلاین',
      'overview.traffic': 'ترافیک (کل)',
      'overview.listeningOn': 'در حال گوش‌دادن روی',
      'overview.publicKey': 'کلید عمومی',
      'overview.ipv4': 'IPv4',
      'overview.ipv6': 'IPv6',
      'overview.dns': 'DNS',
      'overview.mtu': 'MTU',
      'overview.nat': 'دستگاه NAT',
      'overview.configFile': 'فایل کانفیگ',
      'overview.uptime': 'مدت اجرای پنل',
      'overview.status.rendered': 'رندر شده',
      'overview.status.up': 'بالا',
      'overview.status.down': 'پایین',
      'overview.endpointNotSet': 'endpoint تنظیم نشده',
      'overview.active': 'فعال',
      'overview.disabled': 'غیرفعال',
      'overview.expired': 'منقضی',

      'peers.title': 'کاربران',
      'peers.desc': 'دستگاه‌هایی که اجازهٔ استفاده از تونل را دارند. هر کاربر کلید و آدرس اختصاصی دارد.',
      'peers.search': 'فیلتر بر اساس نام یا آدرس',
      'peers.add': 'کاربر جدید',
      'peers.th.peer': 'کاربر',
      'peers.th.addresses': 'آدرس‌ها',
      'peers.th.status': 'وضعیت',
      'peers.th.handshake': 'آخرین دست‌دادن',
      'peers.th.traffic': 'ترافیک',
      'peers.th.actions': 'عملیات',
      'peers.empty.filtered': 'هیچ کاربری با این فیلتر مطابقت ندارد.',
      'peers.empty.none': 'هنوز کاربری نیست — اولین دستگاه را بسازید.',
      'peers.status.disabled': 'غیرفعال',
      'peers.status.expired': 'منقضی',
      'peers.status.online': 'آنلاین',
      'peers.status.idle': 'بی‌فعالیت',
      'peers.pskTitle': 'کلید از پیش اشتراکی فعال است',
      'peers.action.config': 'کانفیگ',
      'peers.action.handout': 'راهنمای اتصال',
      'peers.action.disable': 'غیرفعال',
      'peers.action.enable': 'فعال',
      'peers.action.rotate': 'چرخش کلید',
      'peers.action.delete': 'حذف',

      'server.title': 'سرور',
      'server.desc': 'آدرس‌دهی اینترفیس، endpoint و کانفیگ تولیدشدهٔ WireGuard.',
      'server.preview': 'پیش‌نمایش کانفیگ',
      'server.rotate': 'چرخش کلیدها',
      'server.apply': 'اعمال کانفیگ',
      'server.transport.title': 'ترنسپورت',
      'server.transport.label': 'کلاینت‌ها چگونه به این سرور وصل می‌شوند',
      'server.transport.opt.direct': 'UDP مستقیم — WireGuard استاندارد',
      'server.transport.opt.amneziawg': 'AmneziaWG — UDP مبهم‌شده (اثر انگشت WireGuard را پنهان می‌کند)',
      'server.transport.opt.wss': 'WSS / TCP 443 — WireGuard داخل TLS و wstunnel',
      'server.transport.host': 'هاست عمومی (گواهی TLS)',
      'server.transport.hostHelp': 'می‌تواند دامنهٔ پشت CDN باشد. باید با گواهی مطابقت داشته باشد.',
      'server.transport.port': 'پورت عمومی TCP',
      'server.transport.path': 'مسیر مخفی ارتقا',
      'server.transport.pathPlaceholder': 'هنگام ذخیره ساخته می‌شود',
      'server.transport.pathHelp': 'بین wstunnel و location نگینکس مشترک است و مثل یک رمز کلاینت عمل می‌کند.',
      'server.transport.local': 'پورت UDP محلی سمت کلاینت',
      'server.transport.localHelp': 'endpoint در WireGuard به <code>127.0.0.1:this</code> تبدیل می‌شود.',
      'server.transport.tls': 'استفاده از TLS (wss://) — روشن بماند',
      'server.transport.regenerate': 'تولید مجدد مجموعهٔ مبهم‌سازی',
      'server.transport.regenerateHelp': 'همهٔ مقادیر باید در کلاینت یکسان باشند؛ مجموعهٔ تکراری راحت‌تر شناسایی می‌شود.',
      'server.transport.save': 'ذخیرهٔ ترنسپورت',
      'server.transport.plan': 'راه‌اندازی سرور…',
      'server.if.title': 'تنظیمات اینترفیس',
      'server.if.hint': 'برای همهٔ کاربران زیر اعمال می‌شود مگر اینکه بازنویسی شود',
      'server.if.endpoint': 'endpoint عمومی (IP یا نام میزبان)',
      'server.if.endpointHelp': 'کلاینت‌ها به اینجا وصل می‌شوند. پیش از تحویل کانفیگ پر کنید.',
      'server.if.port': 'پورت شنود (UDP)',
      'server.if.v4': 'آدرس / CIDR نسخهٔ ۴',
      'server.if.v6': 'آدرس / CIDR نسخهٔ ۶',
      'server.if.dns': 'DNS برای کلاینت‌ها',
      'server.if.mtu': 'MTU',
      'server.if.wan': 'اینترفیس WAN (NAT)',
      'server.if.allowed': 'AllowedIPs کلاینت',
      'server.if.allowedHelp': 'برای تونل تفکیک‌شده فقط از <code>10.8.0.0/24</code> استفاده کنید.',
      'server.if.keepalive': 'keepalive کلاینت (ثانیه)',
      'server.if.save': 'ذخیرهٔ اینترفیس',
      'server.key.title': 'کلید عمومی سرور',
      'server.key.hint': 'از این صفحه چیز دیگری به اشتراک نگذارید',
      'server.key.public': 'کلید عمومی',
      'server.key.private': 'کلید خصوصی',
      'server.key.privateValue': 'روی سرور نگهداری می‌شود و هرگز توسط API نمایش داده نمی‌شود',
      'server.key.created': 'تاریخ ساخت',

      'activity.title': 'فعالیت‌ها',
      'activity.desc': 'هر تغییری که از طریق پنل یا CLI انجام شده است.',
      'activity.refresh': 'به‌روزرسانی',
      'activity.th.when': 'زمان',
      'activity.th.action': 'عملیات',
      'activity.th.detail': 'جزئیات',
      'activity.th.source': 'منبع',
      'activity.empty': 'هنوز فعالیتی ثبت نشده است.',

      'settings.title': 'تنظیمات',
      'settings.desc': 'دسترسی مدیر، پشتیبان‌گیری و پایش.',
      'settings.password.title': 'تغییر رمز عبور',
      'settings.password.current': 'رمز فعلی',
      'settings.password.next': 'رمز جدید (حداقل ۱۰ کاراکتر)',
      'settings.password.update': 'به‌روزرسانی رمز',
      'settings.backup.title': 'پشتیبان‌گیری',
      'settings.backup.hint': 'کاربران و تنظیمات سرور، بدون تاریخچهٔ ترافیک',
      'settings.backup.download': 'دانلود JSON',
      'settings.backup.restore': 'بازیابی از فایل…',
      'settings.backup.restoreHelp': 'بازیابی کاربران را ادغام می‌کند: کلیدهای عمومی موجود رد می‌شوند.',
      'settings.monitoring.title': 'پایش',
      'settings.metrics.url': 'نشانی متریک‌ها',
      'settings.metrics.format': 'قالب',
      'settings.metrics.formatValue': 'متن Prometheus',
      'settings.metrics.auth': 'احراز هویت',
      'settings.metrics.authValue': 'برای الزام Authorization: Bearer &lt;token&gt; مقدار TW_METRICS_TOKEN را تنظیم کنید',
      'settings.metrics.mode': 'حالت پنل',

      'peer.modal.new': 'کاربر جدید',
      'peer.modal.edit': 'ویرایش {name}',
      'peer.modal.name': 'نام',
      'peer.modal.email': 'ایمیل (اختیاری)',
      'peer.modal.expires': 'تاریخ انقضا (اختیاری)',
      'peer.modal.dns': 'بازنویسی DNS',
      'peer.modal.dnsPlaceholder': 'ارث‌بری از سرور',
      'peer.modal.mtuPlaceholder': 'ارث‌بری',
      'peer.modal.mtu': 'بازنویسی MTU',
      'peer.modal.allowed': 'AllowedIPs',
      'peer.modal.psk': 'استفاده از کلید از پیش اشتراکی (توصیه می‌شود)',
      'peer.modal.notes': 'یادداشت‌ها',
      'peer.modal.cancel': 'انصراف',
      'peer.modal.create': 'ساخت کاربر',
      'peer.modal.save': 'ذخیرهٔ تغییرات',
      'peer.modal.notesPlaceholder': 'یادداشت داخلی دربارهٔ این دستگاه',

      'config.title': '{name} — کانفیگ WireGuard',
      'config.alt': 'کد QR وایرگارد',
      'config.hint': 'در موبایل: برنامهٔ WireGuard را باز کنید → <strong>+</strong> → این کد را اسکن کنید. در دسکتاپ: فایل <code>.conf</code> را دانلود و وارد کنید.',
      'config.transportNote': 'ترنسپورت WSS فعال است: این endpoint عمداً <code>127.0.0.1</code> است. ابتدا wstunnel را روی این دستگاه اجرا کنید — دستور دقیق در <strong>کاربران → راهنمای اتصال</strong> است.',
      'config.copy': 'کپی',

      'confirm.title': 'مطمئن هستید؟',
      'confirm.cancel': 'انصراف',
      'confirm.yes': 'تأیید',

      'common.close': 'بستن',
      'common.download': 'دانلود .conf',

      'js.notSignedIn': 'وارد نشده‌اید',
      'js.requestFailed': 'درخواست ناموفق بود ({status})',
      'js.never': 'هرگز',
      'js.secondsAgo': '{n} ثانیه پیش',
      'js.minutesAgo': '{n} دقیقه پیش',
      'js.hoursAgo': '{n} ساعت پیش',
      'js.daysAgo': '{n} روز پیش',
      'js.refreshed': 'به‌روزرسانی شد',
      'js.dryBanner': 'حالت آزمایشی: کاربران و کانفیگ‌ها به‌طور عادی مدیریت می‌شوند اما چیزی در کرنل بارگذاری نمی‌شود. برای فعال‌سازی تونل، پنل را با <code>TW_MODE=live</code> روی سرور VPN اجرا کنید.',
      'js.missingTools': 'ابزارهای WireGuard موجود یا قابل استفاده نیستند: {error}. <code>wireguard-tools</code> را نصب و دوباره تلاش کنید.',
      'js.noEndpoint': 'هنوز endpoint عمومی تنظیم نشده است. آن را در <strong>سرور</strong> وارد کنید تا کانفیگ کلاینت به میزبان درست اشاره کند.',
      'js.wssBanner': 'ترنسپورت WSS: WireGuard داخل wstunnel روی TCP 443 منتقل می‌شود، نه UDP خام. کلاینت‌ها باید هنگام اتصال wstunnel را اجرا کنند — راهنمای هر کاربر را از <strong>کاربران</strong> تحویل دهید.',
      'js.awgBanner': 'ترنسپورت AmneziaWG: پارامترهای مبهم‌سازی بخشی از هر کانفیگ هستند. کلاینت‌ها به نسخهٔ AmneziaWG نیاز دارند و پنل از <code>awg</code> / <code>awg-quick</code> استفاده می‌کند.',
      'js.rendered': 'رندر شد',
      'js.applied': 'اعمال شد',
      'js.appliedPeers': '{label} · {count} کاربر',
      'js.dryPreview': 'پیش‌نمایش حالت آزمایشی',
      'js.noPeersOverview': 'هنوز کاربری نیست. از بخش <strong>کاربران</strong> یکی بسازید.',
      'js.couldNotLoadHandout': 'بارگذاری راهنمای اتصال ممکن نشد',
      'js.peerDisabled': '{name} غیرفعال شد',
      'js.peerEnabled': '{name} فعال شد',
      'js.rotatePeerTitle': 'چرخش کلیدها؟',
      'js.rotatePeerText': 'یک جفت کلید جدید برای {name} ساخته می‌شود. دستگاه باید کانفیگش را دوباره وارد کند.',
      'js.keysRotated': 'کلیدها چرخانده شد — کانفیگ جدید را تحویل دهید',
      'js.deletePeerTitle': 'حذف کاربر؟',
      'js.deletePeerText': '{name} پس از اعمال کانفیگ بعدی بلافاصله دسترسی‌اش را از دست می‌دهد.',
      'js.peerDeleted': 'کاربر حذف شد',
      'js.peerUpdated': 'کاربر به‌روزرسانی شد',
      'js.peerCreated': 'کاربر ساخته شد',
      'js.couldNotLoadConfig': 'بارگذاری کانفیگ ممکن نشد',
      'js.configCopied': 'کانفیگ کپی شد',
      'js.clipboardBlocked': 'مرورگر اجازهٔ دسترسی به کلیپ‌بورد را نداد',
      'js.savedPush': 'ذخیره شد. برای اعمال، کانفیگ را push کنید.',
      'js.interfaceSaved': 'اینترفیس ذخیره شد',
      'js.transportSaved': 'ترنسپورت ذخیره شد',
      'js.obfuscationGenerated': 'مجموعهٔ مبهم‌سازی جدید ساخته شد',
      'js.transportNotes': 'نکات ترنسپورت…',
      'js.serverSetup': 'راه‌اندازی سرور…',
      'js.serverSetupTitle': 'راه‌اندازی سرور — {label}',
      'js.generatedConfig': 'کانفیگ تولیدشدهٔ سرور',
      'js.rotateServerTitle': 'چرخش کلیدهای سرور؟',
      'js.rotateServerText': 'همهٔ کانفیگ‌های موجود کلاینت از کار می‌افتند. پس از آن برای همهٔ کاربران کانفیگ تازه بسازید.',
      'js.serverKeysRotated': 'کلیدهای سرور چرخانده شد — کانفیگ کاربران را دوباره صادر کنید',
      'js.handoutTitle': '{name} — راهنمای اتصال کلاینت',
      'js.passwordShort': 'رمز جدید باید حداقل ۱۰ کاراکتر باشد',
      'js.passwordUpdated': 'رمز به‌روزرسانی شد — دوباره وارد شوید',
      'js.restored': '{n} کاربر بازیابی شد',
      'js.loginChecking': 'در حال بررسی…',
      'js.loginFailed': 'ورود ناموفق بود',
      'js.loginUnreachable': 'دسترسی به پنل ممکن نیست: {message}',

      'transport.hint.direct': 'UDP مستقیم',
      'transport.hint.amneziawg': 'AmneziaWG (UDP)',
      'transport.hint.wss': 'WSS / TCP 443',
      'transport.label.direct': 'UDP مستقیم',
      'transport.label.amneziawg': 'AmneziaWG',
      'transport.label.wss': 'WSS / wstunnel',
      'transport.desc.direct': 'WireGuard استاندارد روی UDP. سریع‌ترین گزینه، اما ISPهایی که UDP را می‌بندند یا دست‌دادن WireGuard را انگشت‌نگاری می‌کنند مسدودش می‌کنند.',
      'transport.desc.amneziawg': 'AmneziaWG همچنان UDP است اما هدرهای دست‌دادن و padding بسته‌ها را تصادفی می‌کند. وقتی UDP کار می‌کند ولی WireGuard خام شناسایی می‌شود مناسب است.',
      'transport.desc.wss': 'WireGuard داخل wstunnel روی WebSocket + TLS و TCP 443. وقتی UDP کاملاً مسدود است مناسب است؛ ترافیک شبیه HTTPS معمولی دیده می‌شود.'
    }
  };

  function normalizeLang(value) {
    return SUPPORTED.includes(value) ? value : DEFAULT_LANG;
  }

  let current = DEFAULT_LANG;
  try {
    current = normalizeLang(localStorage.getItem(STORAGE_KEY));
  } catch {
    current = DEFAULT_LANG;
  }

  const subscribers = new Set();

  function has(key) {
    return Boolean(messages[current] && Object.prototype.hasOwnProperty.call(messages[current], key));
  }

  function t(key, params) {
    let text = (messages[current] && messages[current][key]) ?? (messages.en[key] ?? key);
    if (params) {
      for (const [name, value] of Object.entries(params)) {
        text = text.split(`{${name}}`).join(String(value));
      }
    }
    return text;
  }

  function isRTL() {
    return current === 'fa';
  }

  function applyDom(root = document) {
    root.querySelectorAll('[data-i18n]').forEach((node) => {
      const key = node.getAttribute('data-i18n');
      if (key) node.textContent = t(key);
    });
    root.querySelectorAll('[data-i18n-html]').forEach((node) => {
      const key = node.getAttribute('data-i18n-html');
      if (key) node.innerHTML = t(key);
    });
    root.querySelectorAll('[data-i18n-placeholder]').forEach((node) => {
      const key = node.getAttribute('data-i18n-placeholder');
      if (key) node.setAttribute('placeholder', t(key));
    });
    root.querySelectorAll('[data-i18n-title]').forEach((node) => {
      const key = node.getAttribute('data-i18n-title');
      if (key) node.setAttribute('title', t(key));
    });
    root.querySelectorAll('[data-i18n-aria]').forEach((node) => {
      const key = node.getAttribute('data-i18n-aria');
      if (key) node.setAttribute('aria-label', t(key));
    });
  }

  function updateToggle() {
    document.querySelectorAll('[data-lang-toggle]').forEach((button) => {
      button.textContent = t('lang.switch');
      button.setAttribute('title', current === 'fa' ? 'Switch to English' : 'تغییر به فارسی');
    });
  }

  function apply() {
    document.documentElement.lang = current;
    document.documentElement.dir = isRTL() ? 'rtl' : 'ltr';
    const titleNode = document.querySelector('[data-i18n-document-title]');
    if (titleNode) document.title = t(titleNode.getAttribute('data-i18n-document-title'));
    applyDom();
    updateToggle();
  }

  function setLang(lang) {
    current = normalizeLang(lang);
    try {
      localStorage.setItem(STORAGE_KEY, current);
    } catch {
      // storage may be unavailable in private mode; the choice still applies now
    }
    apply();
    subscribers.forEach((fn) => fn(current));
  }

  function toggle() {
    setLang(current === 'fa' ? 'en' : 'fa');
  }

  function onChange(fn) {
    subscribers.add(fn);
    return () => subscribers.delete(fn);
  }

  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-lang-toggle]');
    if (!button) return;
    event.preventDefault();
    toggle();
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', apply);
  } else {
    apply();
  }

  window.TW_I18N = {
    t,
    apply,
    setLang,
    toggle,
    onChange,
    isRTL,
    get lang() {
      return current;
    },
    has,
  };
  window.t = t;
})();
