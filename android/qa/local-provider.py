from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
import ssl, json, sys, time
class Provider(BaseHTTPRequestHandler):
    def do_POST(self):
        length = int(self.headers.get('Content-Length', 0))
        body = json.loads(self.rfile.read(length))
        if self.path != '/v1/chat/completions' or body.get('model') != 'fixture-chat':
            return self.send_error(400)
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.end_headers()
        for content in ['Android fixture started. ', 'Android fixture continued in background.']:
            time.sleep(2 if content.startswith('Android fixture started') else 18)
            frame={'id':'local-fixture','object':'chat.completion.chunk','created':0,'model':'fixture-chat','choices':[{'index':0,'delta':{'content':content},'finish_reason':None}]}
            self.wfile.write(('data: '+json.dumps(frame)+'\n\n').encode());self.wfile.flush()
        self.wfile.write(b'data: [DONE]\n\n');self.wfile.flush()
server = ThreadingHTTPServer(('127.0.0.1',9443), Provider)
context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain(sys.argv[1],sys.argv[2])
server.socket=context.wrap_socket(server.socket,server_side=True)
server.serve_forever()
