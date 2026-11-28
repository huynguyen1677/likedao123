import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const FIXTURE_VI_PATH = path.resolve(process.cwd(), 'tests', 'fixtures', 'facebook-fanpage-vi.html');
const FIXTURE_EN_PATH = path.resolve(process.cwd(), 'tests', 'fixtures', 'facebook-fanpage-en.html');
const BUILT_DIR = path.resolve(process.cwd(), '.output', 'chrome-mv3');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
};

function startStaticServer(rootDir: string): Promise<{ server: http.Server; baseUrl: string }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url ?? '/').split('?')[0]!;
      const safeRel = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
      const filePath = path.join(rootDir, safeRel === '/' ? 'sidepanel.html' : safeRel);
      if (!filePath.startsWith(rootDir) || !fs.existsSync(filePath)) {
        res.statusCode = 404;
        res.end('Not found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.setHeader('Content-Type', MIME_TYPES[ext] ?? 'application/octet-stream');
      fs.createReadStream(filePath).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to bind static server'));
        return;
      }
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test.describe('Facebook Fanpage Assistant — Fixture-based E2E Verification', () => {
  let server: http.Server | null = null;
  let baseUrl = '';

  test.beforeAll(async () => {
    if (fs.existsSync(path.join(BUILT_DIR, 'sidepanel.html'))) {
      const started = await startStaticServer(BUILT_DIR);
      server = started.server;
      baseUrl = started.baseUrl;
    }
  });

  test.afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
  });

  test('renders built Side Panel cleanly with no horizontal scrollbar and validates multi-link input', async ({
    page,
  }) => {
    test.skip(!baseUrl, 'Run pnpm build before E2E tests');

    await page.goto(`${baseUrl}/sidepanel.html`);

    // Verify no horizontal overflow on narrow Side Panel viewport (420px)
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);

    // Title & immutable safety rules visible
    await expect(page.getByText('Facebook Fanpage Assistant')).toBeVisible();
    await expect(page.getByText('Bỏ qua bài đã tương tác')).toBeVisible();
    await expect(page.getByText('Giữ nguyên cảm xúc hiện tại')).toBeVisible();

    // Enter multiple links: 2 valid, 1 duplicate, 1 spoofed invalid
    const textarea = page.locator('#fanpage-links-input');
    await textarea.fill(
      [
        'https://www.facebook.com/techvietnam',
        'https://m.facebook.com/techvietnam?fbclid=TRACKING',
        'https://www.facebook.com/opensourcedaily',
        'https://facebook.com.phishing.example/bad',
      ].join('\n'),
    );

    await expect(page.getByText('2 đường dẫn hợp lệ')).toBeVisible();
    await expect(page.getByText('1 không hợp lệ')).toBeVisible();
    await expect(page.getByText('1 trùng lặp')).toBeVisible();

    // Check invalid date range disables start button
    await page.locator('#start-date-input').fill('2026-12-05');
    await page.locator('#end-date-input').fill('2026-11-28');
    await expect(page.getByRole('button', { name: /BẮT ĐẦU QUÉT/i })).toBeDisabled();

    // Restore valid date range
    await page.locator('#start-date-input').fill('2026-11-01');
    await expect(page.getByRole('button', { name: /BẮT ĐẦU QUÉT/i })).toBeEnabled();

    // Check navigation across all 5 screens
    for (const navLabel of ['Tiến trình', 'Bài viết', 'Lịch sử', 'Cài đặt', 'Trang chủ']) {
      await page.getByRole('button', { name: navLabel }).click();
    }
  });

  test('verifies Vietnamese & English synthetic Facebook Fanpage fixtures preserve reactions and isolate comment Like buttons', async ({
    page,
  }) => {
    await page.goto(`file://${FIXTURE_VI_PATH.replace(/\\/g, '/')}`);

    // Inspect fixture DOM behavior: clicking post-level Like toggles ONLY post-level button
    const postBtn = page.locator(
      'article[data-ffa-post-id="post_unreacted_1"] [data-ffa-role="post-actions"] button',
    );
    await expect(postBtn).toHaveAttribute('aria-label', 'Thích');
    await expect(postBtn).toHaveAttribute('aria-pressed', 'false');
    await postBtn.click();
    await expect(postBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(postBtn).toHaveAttribute('aria-label', 'Bỏ thích');

    // Already Love post remains untouched
    const loveBtn = page.locator(
      'article[data-ffa-post-id="post_already_love"] [data-ffa-role="post-actions"] button',
    );
    await expect(loveBtn).toHaveAttribute('aria-label', 'Gỡ Yêu thích');

    // English fixture loads and distinguishes outer post from nested shared origin & comment Like
    await page.goto(`file://${FIXTURE_EN_PATH.replace(/\\/g, '/')}`);
    await expect(page.locator('article[data-ffa-post-id="en_post_haha"]')).toBeVisible();
    await expect(
      page.locator('article[data-ffa-post-id="en_post_1"] [data-ffa-role="comment"] button'),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(
      page.locator('article[data-ffa-post-id="en_post_1"] [data-ffa-role="post-actions"] button'),
    ).toHaveAttribute('aria-pressed', 'false');
  });
});
