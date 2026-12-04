// What the page names, with ?hash=. The hub itself is a chunk of its own: the pages it loads on demand import
// from that chunk, and would run the hub a second time if they had to import this address instead.
import('./app.js');
