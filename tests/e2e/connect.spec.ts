import { expect, test } from '@playwright/test';

test.describe('CONNECT Browser End-to-End Flow', () => {
  test('Two freshly registered users collaborate and publish content without demo accounts', async ({ browser }) => {
    const uniqueTag = Date.now().toString(36);
    const password = `E2eStrong!_${uniqueTag}_1`;

    const contextA = await browser.newContext();
    const contextB = await browser.newContext();
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();

    // 1. Register User A via UI
    await pageA.goto('/register');
    await pageA.getByPlaceholder('you@domain.com').fill(`e2e_a_${uniqueTag}@example.com`);
    await pageA.getByPlaceholder('your_handle').fill(`e2e_a_${uniqueTag}`);
    await pageA.getByPlaceholder('Your Name').fill('E2E User A');
    await pageA.getByPlaceholder('Create a strong password').fill(password);
    await pageA.getByRole('button', { name: 'Create Account' }).click();
    await expect(pageA.getByRole('button', { name: 'Launch CONNECT' })).toBeVisible();
    await pageA.getByRole('button', { name: 'Launch CONNECT' }).click();
    await expect(pageA.getByRole('button', { name: 'Create Post' })).toBeVisible();

    // 2. Session persists across reload
    await pageA.reload();
    await expect(pageA.getByRole('button', { name: 'Create Post' })).toBeVisible();

    // 3. Register User B via UI
    await pageB.goto('/register');
    await pageB.getByPlaceholder('you@domain.com').fill(`e2e_b_${uniqueTag}@example.com`);
    await pageB.getByPlaceholder('your_handle').fill(`e2e_b_${uniqueTag}`);
    await pageB.getByPlaceholder('Your Name').fill('E2E User B');
    await pageB.getByPlaceholder('Create a strong password').fill(password);
    await pageB.getByRole('button', { name: 'Create Account' }).click();
    await expect(pageB.getByRole('button', { name: 'Launch CONNECT' })).toBeVisible();
    await pageB.getByRole('button', { name: 'Launch CONNECT' }).click();
    await expect(pageB.getByRole('button', { name: 'Create Post' })).toBeVisible();

    // 4. User A creates a public post
    await pageA.getByRole('button', { name: 'Create Post' }).click();
    await pageA.getByPlaceholder("What's on your mind? Use #hashtags and @mentions...").fill(`Browser E2E post #${uniqueTag}`);
    await pageA.getByRole('button', { name: 'Publish Post' }).click();
    await expect(pageA.getByText(`Browser E2E post #${uniqueTag}`)).toBeVisible();

    // 5. User B refreshes feed and sees User A's post
    await pageB.getByRole('button', { name: 'Refresh feed' }).click();
    await expect(pageB.getByText(`Browser E2E post #${uniqueTag}`)).toBeVisible();

    await contextA.close();
    await contextB.close();
  });
});
