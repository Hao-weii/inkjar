/* Inkjar 本地收藏庫（IndexedDB）：items 存文章，images 存離線圖片 */

const MDV_DB_NAME = 'inkjar';
const MDV_DB_VERSION = 1;
let mdvDbPromise = null;

function mdvOpenDb() {
  if (mdvDbPromise) return mdvDbPromise;
  mdvDbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(MDV_DB_NAME, MDV_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('items')) {
        const items = db.createObjectStore('items', { keyPath: 'id' });
        items.createIndex('savedAt', 'savedAt');
        items.createIndex('postKey', 'postKey');
      }
      if (!db.objectStoreNames.contains('images')) {
        const images = db.createObjectStore('images', { keyPath: 'key' });
        images.createIndex('itemId', 'itemId');
      }
      if (!db.objectStoreNames.contains('kv')) {
        db.createObjectStore('kv');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { mdvDbPromise = null; reject(req.error); };
  });
  return mdvDbPromise;
}

function mdvTx(storeNames, mode, work) {
  return mdvOpenDb().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(storeNames, mode);
    let result;
    Promise.resolve(work(tx)).then((value) => { result = value; }, reject);
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('transaction aborted'));
  }));
}

function mdvReq(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function mdvDbPutItem(item) {
  return mdvTx(['items'], 'readwrite', (tx) => mdvReq(tx.objectStore('items').put(item)));
}

async function mdvDbGetItem(id) {
  return mdvTx(['items'], 'readonly', (tx) => mdvReq(tx.objectStore('items').get(id)));
}

async function mdvDbFindByPostKey(postKey) {
  if (!postKey) return null;
  return mdvTx(['items'], 'readonly', (tx) => mdvReq(tx.objectStore('items').index('postKey').get(postKey)));
}

async function mdvDbAllItems() {
  const items = await mdvTx(['items'], 'readonly', (tx) => mdvReq(tx.objectStore('items').getAll()));
  return (items || []).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
}

async function mdvDbDeleteItem(id) {
  return mdvTx(['items', 'images'], 'readwrite', async (tx) => {
    tx.objectStore('items').delete(id);
    const keys = await mdvReq(tx.objectStore('images').index('itemId').getAllKeys(id));
    keys.forEach((key) => tx.objectStore('images').delete(key));
  });
}

async function mdvDbPutImage(record) {
  return mdvTx(['images'], 'readwrite', (tx) => mdvReq(tx.objectStore('images').put(record)));
}

async function mdvDbImagesFor(itemId) {
  return mdvTx(['images'], 'readonly', (tx) => mdvReq(tx.objectStore('images').index('itemId').getAll(itemId)));
}

/* 小型設定值：例如使用者選的資料夾（FileSystemDirectoryHandle 只能存在 IndexedDB） */
async function mdvKvGet(key) {
  return mdvTx(['kv'], 'readonly', (tx) => mdvReq(tx.objectStore('kv').get(key)));
}

async function mdvKvSet(key, value) {
  return mdvTx(['kv'], 'readwrite', (tx) => mdvReq(
    value === undefined ? tx.objectStore('kv').delete(key) : tx.objectStore('kv').put(value, key)
  ));
}

async function mdvDbAllImages() {
  return mdvTx(['images'], 'readonly', (tx) => mdvReq(tx.objectStore('images').getAll()));
}
