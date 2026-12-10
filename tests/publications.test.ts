import test from "node:test";
import assert from "node:assert/strict";
import { publicationIdentity } from "../src/server/domain.ts";

test("publication aliases are canonical across platforms without fetching user links", () => {
  const aliases = [
    ["https://youtu.be/Abc_123-xyz?si=x", "https://www.youtube.com/shorts/Abc_123-xyz"],
    ["https://vk.ru/clip-12_34?share=1", "https://vk.com/clip-12_34"],
    ["https://vk.com/clip-12_34", "https://vkvideo.ru/video-12_34"],
    ["https://vk.com/feed?z=video-12_34%2Fhash", "https://vk.com/video-12_34"],
    ["https://t.me/s/Foxford/00123", "https://telegram.me/foxford/123"],
    ["https://instagram.com/reel/Abc123/?igsh=x", "https://www.instagram.com/p/Abc123/"],
    ["https://rutube.ru/shorts/abcdef0123456789abcdef0123456789/", "https://rutube.ru/video/abcdef0123456789abcdef0123456789/"],
    ["https://tiktok.com/@one/video/00123", "https://www.tiktok.com/@two/video/123?share=1"],
  ];
  for (const [a,b] of aliases) assert.equal(publicationIdentity(a).key, publicationIdentity(b).key);
  assert.equal(publicationIdentity("https://dzen.ru/video/watch/AbCd123?share=1").platform, "dzen");
  assert.equal(publicationIdentity("https://example.org/post/1?utm_source=x&b=2&a=1#x").key, "url:https://example.org/post/1?a=1&b=2");
});

test("unsafe publication URLs and non-public or ambiguous links are rejected", () => {
  for (const link of ["javascript:alert(1)", "http://example.org/x", "https://user:pass@example.org/x", "https://example.org:8443/x", "https://localhost/x", "https://127.0.0.1/x", "https://10.0.0.1/x", "https://host.internal/x", "https://youtu.be/no", "https://t.me/+private", "https://vm.tiktok.com/short", "https://evil.tiktok.com/@x/video/1"])
    assert.throws(() => publicationIdentity(link), link);
});
