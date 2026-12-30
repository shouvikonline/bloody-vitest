import extra from './worker-dep'
self.onmessage = () => self.postMessage(extra)
