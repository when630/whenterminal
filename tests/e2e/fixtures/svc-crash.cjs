// Test service: dies right away with a non-zero code.
console.error('Error: listen EADDRINUSE: address already in use 127.0.0.1:8787')
process.exit(1)
