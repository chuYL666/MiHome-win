import {expect,it} from 'vitest';
import {speakerTransportOrder} from './ui/speaker-page';

it('puts the previous track on the left and the next track on the right',()=>{
 expect(speakerTransportOrder).toEqual(['previous','playback','next']);
});
