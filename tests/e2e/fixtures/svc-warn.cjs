// 경고 줄만 내는 서비스: 줄에 error가 들어 있어도 WARN이 앞이라 경고 (기본 설정에선 alert 없음)
console.log('2026-12-08T09:24:23.818+09:00  WARN 27192 --- [main] HikariPool : connection error, retrying')
console.log('pool ready')
setInterval(() => {}, 1 << 30)
