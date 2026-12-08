// 시험용 서비스: 1.5초 뒤에 포트를 연다 (앞 서비스가 늦게 RUNNING이 되는 경우)
const http = require('http')
const port = Number(process.env.PORT || 47821)
setTimeout(() => {
  http.createServer((q, r) => r.end('hi')).listen(port, '127.0.0.1', () => console.log(`backend ready on ${port}`))
}, 1500)
