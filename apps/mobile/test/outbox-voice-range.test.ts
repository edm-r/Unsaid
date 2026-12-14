import { binaryRange } from '../src/features/outbox/voice-adapter';

test('decodes exact bounded ranges without a full-file or Node Buffer dependency',()=>{
 for(const [base64,bytes]of [['T2dnUw==',[79,103,103,83]],['AA==',[0]],['AAA=',[0,0]],['////',[255,255,255]]]as const)expect([...binaryRange(base64,bytes.length)]).toEqual(bytes);
 expect(binaryRange('AAAA'.repeat(87381)+'AA==',262144)).toHaveLength(262144);
});
test('rejects malformed, noncanonical, oversized and length-mismatched native ranges',()=>{
 for(const [encoded,size]of [['',1],['T2dnUw==',5],['AB==',1],['AAB=',2],['////',262145],['AA=A',2],['A===',1],['AAAA',4],['!!!!',3]]as const)expect(()=>binaryRange(encoded,size)).toThrow('VOICE_INVALID_RANGE');
});
