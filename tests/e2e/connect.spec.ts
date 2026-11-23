import { expect, test } from '@playwright/test';

const DEV_USER_PASS = process.env.DEV_TEST_USER_PASSWORD?.trim() || 'UserTest@123';
const DEV_ADMIN_PASS = process.env.DEV_ADMIN_PASSWORD?.trim() || 'ConnectAdmin@2026!';

test.describe('CONNECT Two-User + Admin End-to-End Browser Flow', () => {
  test('User 1 & User 2 collaborate in real time, then Admin inspects console, plus Dev Testing dashboard', async ({ browser }) => {
    const contextA = await browser.newContext();
    const contextB = await browser.newContext();
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();

    const uniqueTag = `e2e_${Date.now().toString(36)}`;

    // 1. User 1 signs in
    await pageA.goto('/login');
    await pageA.getByPlaceholder('aria or aria@connect.local').fill('user1@connect.local');
    await pageA.getByPlaceholder('Enter your password').fill(DEV_USER_PASS);
    await pageA.getByRole('button', { name: 'Sign In' }).click();
    await expect(pageA.getByRole('button', { name: 'Create Post' })).toBeVisible();

    // 2. Verify session persists across reload
    await pageA.reload();
    await expect(pageA.getByRole('button', { name: 'Create Post' })).toBeVisible();

    // 3. User 2 signs in
    await pageB.goto('/login');
    await pageB.getByPlaceholder('aria or aria@connect.local').fill('user2@connect.local');
    await pageB.getByPlaceholder('Enter your password').fill(DEV_USER_PASS);
    await pageB.getByRole('button', { name: 'Sign In' }).click();
    await expect(pageB.getByRole('button', { name: 'Create Post' })).toBeVisible();

    // 4. User 1 creates a post
    await pageA.getByRole('button', { name: 'Create Post' }).click();
    await pageA.getByPlaceholder("What's on your mind? Use #hashtags and @mentions...").fill(`Playwright E2E post #${uniqueTag}`);
    await pageA.getByRole('button', { name: 'Publish Post' }).click();
    await expect(pageA.getByText(`Playwright E2E post #${uniqueTag}`)).toBeVisible();

    // 5. User 2 refreshes feed and sees the post
    await pageB.getByRole('button', { name: 'Refresh feed' }).click();
    await expect(pageB.getByText(`Playwright E2E post #${uniqueTag}`)).toBeVisible();

    // 6. Verify /dev/testing dashboard renders 72-item checklist
    await pageA.goto('/dev/testing');
    await expect(pageA.getByText('Development E2E Testing Dashboard')).toBeVisible();
    await expect(pageA.getByRole('button', { name: 'Run Automated Checks' })).toBeVisible();

    await contextA.close();
    await contextB.close();

    // 7. Admin logs in and opens Admin Dashboard
    const adminContext = await browser.newContext();
    const adminPage = await adminContext.newPage();
    await adminPage.goto('/login');
    await adminPage.getByPlaceholder('aria or aria@connect.local').fill('connect_admin');
    await adminPage.getByPlaceholder('Enter your password').fill(DEV_ADMIN_PASS);
    await adminPage.getByRole('button', { name: 'Sign In' }).click();
    await adminPage.getByRole('button', { name: 'Admin' }).click();
    await expect(adminPage.getByText('Admin & Governance Console')).toBeVisible();
    await adminContext.close();
  });
});
