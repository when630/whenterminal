// 시험용: 포트를 잡고 있는 남의 프로세스 (서비스 PORT BUSY). node hold-port.cjs <포트>
const http = require('http')
const port = Number(process.argv[2])
http.createServer((q, r) => r.end('busy')).listen(port, '127.0.0.1', () => console.log('holding'))
