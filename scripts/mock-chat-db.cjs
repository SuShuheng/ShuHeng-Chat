// Fixtures must seed the application's real schema, not create a second or
// stale schema. No version is passed when subsequently opening IndexedDB.
async function waitForChatDatabase(page) {
  await page.waitForFunction(async () => {
    if (window.seekDeckUIReady !== true) return false
    const databases = await window.indexedDB.databases()
    return databases.some(db => db.name === 'chat-demo' && db.version > 0)
  }, undefined, {timeout: 10000})
}

module.exports = {waitForChatDatabase}
