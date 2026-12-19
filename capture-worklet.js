// Mic capture worklet for Chotu Talk: forwards each 128-sample block of the first input channel to the page.
class ChotuCapture extends AudioWorkletProcessor {
  process(inputs) {
    const c = inputs[0] && inputs[0][0];
    if (c) this.port.postMessage(c.slice());
    return true;
  }
}
registerProcessor('chotu-cap', ChotuCapture);
