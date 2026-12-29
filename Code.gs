/** Đồng bộ Quản Lý Thẻ Visa. Dữ liệu đã được mã hóa trên PC/iPhone trước khi gửi tới đây. */
var FILE_NAME = 'QuanLyTheVisa-dongbo.txt';

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    return out_(handle_(JSON.parse(e.postData.contents)));
  } catch (err) {
    return out_({ error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

function doGet() {
  return out_({ ok: true, app: 'Quan Ly The Visa' });
}

function handle_(q) {
  var p = PropertiesService.getScriptProperties();
  if (q.a === 'hello') {
    var salt = p.getProperty('salt');
    if (!salt) {
      salt = Utilities.getUuid();
      p.setProperty('salt', salt);
    }
    return { salt: salt };
  }
  var token = p.getProperty('token');
  if (typeof q.token !== 'string' || q.token.length < 32 || (token && token !== q.token)) return { error: 'auth' };
  var rev = Number(p.getProperty('rev') || 0);
  if (q.a === 'get') {
    if (q.rev === rev) return { same: true, rev: rev };
    return { rev: rev, blob: rev ? file_(p).getBlob().getDataAsString() : '' };
  }
  if (q.a === 'put') {
    if (q.rev !== rev) return { conflict: true, rev: rev };
    if (typeof q.blob !== 'string' || !q.blob) return { error: 'blob' };
    file_(p).setContent(q.blob);
    p.setProperties({ rev: String(rev + 1), token: q.token });
    return { rev: rev + 1 };
  }
  return { error: 'action' };
}

function file_(p) {
  var id = p.getProperty('file');
  if (id) return DriveApp.getFileById(id);
  var f = DriveApp.createFile(FILE_NAME, '');
  p.setProperty('file', f.getId());
  return f;
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/** Chạy hàm này 1 lần trong trình soạn thảo để cấp quyền Drive. */
function CapQuyen() {
  file_(PropertiesService.getScriptProperties());
}

/** Quên mật khẩu đồng bộ: chạy hàm này, rồi ngắt và nối lại trên cả 2 máy. Dữ liệu trên máy không mất. */
function DatLai() {
  var p = PropertiesService.getScriptProperties();
  p.deleteProperty('rev');
  p.deleteProperty('token');
}
