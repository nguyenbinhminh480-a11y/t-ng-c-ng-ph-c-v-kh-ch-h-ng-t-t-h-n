// Cài trang ra màn hình chính. Chrome, Edge và Android cho trang tự mời; iPhone, iPad chỉ cho người dùng tự làm từ nút Chia sẻ.
let ask = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); ask = e; });
addEventListener('appinstalled', () => { ask = null; });
// 'ask': trang mời được ngay; 'share': tự làm từ nút Chia sẻ của Safari; null: đã cài, hoặc trình duyệt không có việc này.
export const way = () => ask ? 'ask' : navigator.standalone === false ? 'share' : null;
export async function install() {
  const e = ask;
  ask = null; // mỗi lời mời chỉ dùng được một lần
  await e.prompt();
  return (await e.userChoice).outcome === 'accepted';
}
