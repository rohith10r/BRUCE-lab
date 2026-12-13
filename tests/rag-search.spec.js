import { test, expect } from '@playwright/test';

test('RAG search in Challenges → RAVAGER CORE', async ({ page }) => {
  // Navigate to the app
  await page.goto('http://localhost:5173');
  
  // Wait for the app to load
  await page.waitForSelector('text=Bruce Lab', { timeout: 10000 });
  
  // Click on Challenges in sidebar
  await page.click('text=Challenges');
  
  // Wait for challenge list to load
  await page.waitForSelector('button:has-text("RAVAGER CORE 3.1.3")', { timeout: 10000 });
  
  // Click the "tools" button for RAVAGER CORE (not the title) - it has title "Docker, scans, Burp notes & export"
  const toolsButton = page.locator('button[title="Docker, scans, Burp notes & export"]').first();
  await expect(toolsButton).toBeVisible();
  await toolsButton.click();
  
  // Verify RagSearch component is rendered in the aside
  await page.waitForSelector('input[placeholder*="Search challenges"]', { timeout: 5000 });
  const searchInput = page.locator('input[placeholder*="Search challenges"]').first();
  await expect(searchInput).toBeVisible();
  
  // Search for "docker" - press Enter to trigger search
  await searchInput.fill('docker');
  await searchInput.press('Enter');
  await page.waitForTimeout(2000); // wait for search results
  
  // Verify RAG search results are rendered - look for the results container in the RAG card
  const ragResults = page.locator('div.card:has-text("Knowledge search") div.space-y-1\\.5').first();
  await expect(ragResults).toBeVisible({ timeout: 10000 });
  
  // Check for result items (they have source table badges)
  const sourceBadge = ragResults.locator('span.rounded.bg-raised.px-1\\.5.py-0\\.5.font-mono.text-\\[9px\\].text-muted').first();
  await expect(sourceBadge).toBeVisible({ timeout: 5000 });
  
  // Expand the first result (click the chevron button in the RAG result)
  const expandButton = ragResults.locator('button:has(svg.lucide-chevron-right)').first();
  await expect(expandButton).toBeVisible();
  await expandButton.click();
  await page.waitForTimeout(500);
  
  // Check for "Send to AI" button (Sparkles icon) and click it
  const aiButton = ragResults.locator('button[title="Send to AI"]').first();
  await expect(aiButton).toBeVisible({ timeout: 5000 });
  
  // Click the →AI button
  await aiButton.click();
  
  // Verify AIChat received the prompt (check if chat input has content from the result)
  const chatInput = page.locator('textarea[placeholder*="Ask"]').first();
  await expect(chatInput).toBeVisible();
  
  const chatValue = await chatInput.inputValue();
  console.log('Chat input value length:', chatValue.length);
  expect(chatValue.length).toBeGreaterThan(100); // Should have substantial content from the RAG hit
  
  console.log('✅ All UI verifications passed!');
});

test('RAG search returns multi-source results', async ({ page }) => {
  await page.goto('http://localhost:5173');
  await page.waitForSelector('text=Bruce Lab', { timeout: 10000 });
  
  // Go to Challenges
  await page.click('text=Challenges');
  await page.waitForSelector('button:has-text("RAVAGER CORE 3.1.3")', { timeout: 10000 });
  
  // Click the "tools" button
  const toolsButton = page.locator('button[title="Docker, scans, Burp notes & export"]').first();
  await toolsButton.click();
  
  // Search for docker - press Enter
  const searchInput = page.locator('input[placeholder*="Search challenges"]').first();
  await searchInput.fill('docker');
  await searchInput.press('Enter');
  await page.waitForTimeout(2000);
  
  // Verify results from multiple source tables
  const ragResults = page.locator('div.card:has-text("Knowledge search") div.space-y-1\\.5').first();
  
  // Check for source badges indicating different source tables
  const sourceBadges = ragResults.locator('span.rounded.bg-raised.px-1\\.5.py-0\\.5.font-mono.text-\\[9px\\].text-muted');
  const badgeCount = await sourceBadges.count();
  console.log('Source badges found:', badgeCount);
  
  // Verify we have results from at least 2 different source tables
  const badgeTexts = [];
  for (const badge of await sourceBadges.all()) {
    badgeTexts.push(await badge.textContent());
  }
  console.log('Source tables:', badgeTexts);
  
  const uniqueSources = new Set(badgeTexts.map(t => t?.trim()));
  expect(uniqueSources.size).toBeGreaterThanOrEqual(2);
  
  console.log('✅ RAG search returns multi-source results!');
});
