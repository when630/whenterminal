// Test service: opens a port, ticks, then prints an error line once.
const http = require('http')
const port = Number(process.env.PORT || 47811)
http.createServer((q, r) => r.end('hi')).listen(port, '127.0.0.1', () => console.log(`\x1b[32mlistening\x1b[0m on http://127.0.0.1:${port}`))
let n = 0
setInterval(() => console.log(`tick ${++n}`), 1000)
setTimeout(() => console.log('Unhandled ERROR: database connection refused'), 3000)
