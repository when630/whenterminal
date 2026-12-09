// 시험용 서비스: Spring Boot·Tomcat 로그 꼴. 오류 패턴 'ERROR'(smart case)에 INFO 줄·소문자 error 줄은 걸리지 않고 ERROR 줄만 걸린다
console.log('2026-12-09T10:03:33.812+09:00  INFO 21744 --- [nio-8300-exec-1] o.apache.coyote.http11.Http11Processor   : Error parsing HTTP request header')
console.log(' Note: further occurrences of this error will be logged at DEBUG level.')
console.log('tomcat ready')
setTimeout(() => console.log('2026-12-09T10:03:40.000+09:00 ERROR 21744 --- [main] o.s.boot.SpringApplication : Application run failed'), 300)
setInterval(() => {}, 1 << 30)
