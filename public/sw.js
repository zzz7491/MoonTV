// moontv-sw-killswitch v1 (2026-12-10)
//
// 本站已整体拆除 Service Worker。旧版 next-pwa 生成的 SW 对文档响应
// 没有状态码过滤，服务端偶发 500/404 时会把错误页写入缓存（start-url
// 永不过期），之后只要网络抖动一次就把存住的错误页反复供出来。
//
// 本文件是标准 kill-switch 自毁版，替换同路径的旧 sw.js：
// 浏览器下次更新检查取到它后，它立即接管、删掉全部 Cache Storage
// 缓存、注销自身，并让已打开的页面重新加载一次（此后一切请求直走
// 网络，再无 SW 参与）。请勿删除本文件：删了会回 404，已装旧 SW 的
// 设备反而可能长期留着旧 SW 与毒缓存。

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // 删除全部缓存（start-url / others / apis / precache 等一律清）
      const cacheNames = await caches.keys();
      await Promise.all(cacheNames.map((name) => caches.delete(name)));

      // 注销自身：此后本源再无 Service Worker
      await self.registration.unregister();

      // 让已打开的页面重新加载，脱离旧 SW 的控制、直走网络
      const clients = await self.clients.matchAll({ type: 'window' });
      clients.forEach((client) => client.navigate(client.url));
    })()
  );
});
