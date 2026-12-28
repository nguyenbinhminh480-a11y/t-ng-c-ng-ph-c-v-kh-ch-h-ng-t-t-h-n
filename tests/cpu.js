// Thời gian chip thật sự làm việc cho tiến trình này, tính bằng ms. Bài kiểm nào đòi nhanh thì đo bằng cái này: máy đang bận việc khác thì đồng hồ treo tường dài ra gấp mấy lần, còn số này gần như đứng yên.
export const cpu = () => { const { user, system } = process.cpuUsage(); return (user + system) / 1000; };
