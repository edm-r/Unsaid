import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mobile = path.join(root, 'apps/mobile');
const mobileRequire = createRequire(path.join(mobile, 'package.json'));
const rnRequire = createRequire(mobileRequire.resolve('react-native'));
const babel = rnRequire('@babel/core');
const preset = rnRequire.resolve('@react-native/babel-preset');
assert.equal(rnRequire('./package.json').version, '0.88.1', 'Review the patch and its regression on an RN upgrade.');

function compile(relative) {
  const filename = rnRequire.resolve(relative);
  return babel.transformSync(fs.readFileSync(filename, 'utf8'), {
    filename, configFile: false, babelrc: false,
    presets: [[preset, { enableBabelRuntime: false }]],
  }).code;
}

const sources = {
  responder: compile('./src/private/renderer/events/ReactNativeResponder.js'),
  touchHistory: compile('./src/private/renderer/events/ResponderTouchHistoryStore.js'),
  pressability: compile('./Libraries/Pressability/Pressability.js'),
  dispatcher: compile('./src/private/renderer/events/dispatchNativeEvent.js'),
};

// Extract the real renderer entry point, without evaluating an entire native
// renderer on Node. Its batching, host-instance resolution and DOM/native edges
// are test doubles; event gating, responder negotiation and Pressability are not.
function rendererEntry(variant) {
  const filename = rnRequire.resolve('./Libraries/Renderer/implementations/ReactFabric-' + variant + '.js');
  const source = fs.readFileSync(filename, 'utf8');
  const tree = babel.parseSync(source, { filename, configFile: false, babelrc: false });
  const found = [];
  function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'FunctionDeclaration' && node.id?.name === 'dispatchEvent') found.push(node);
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object') visit(value);
    }
  }
  visit(tree);
  assert.equal(found.length, 1, 'Expected one real Fabric dispatchEvent entry point.');
  return source.slice(found[0].start, found[0].end);
}
const rendererSources = new Map(['dev', 'prod', 'profiling'].map(variant => [variant, rendererEntry(variant)]));

class HostElement {
  constructor(name, parent = null) {
    this.name = name;
    this.parent = parent;
    this.props = {};
  }
  contains(other) {
    for (let node = other; node; node = node.parent) if (node === this) return true;
    return false;
  }
  measure(callback) { callback(0, 0, 56, 56, 0, 0); }
}
class HostEvent {
  constructor(type, options, nativeEvent, dispatchConfig, touchHistory) {
    Object.assign(this, { type, options, nativeEvent, dispatchConfig, touchHistory });
  }
  persist() {}
}

function evaluate(code, mocks, extra = {}) {
  const exports = {};
  vm.runInNewContext(code, {
    exports, __DEV__: false, console,
    require(specifier) {
      for (const [suffix, value] of Object.entries(mocks)) {
        if (specifier === suffix || specifier.endsWith('/' + suffix)) return { __esModule: true, ...value };
      }
      throw new Error('Unmocked native boundary: ' + specifier);
    },
    ...extra,
  });
  return exports;
}

function harness(variant = 'prod', platform = 'ios') {
  const domEvents = [];
  const dispatched = [];
  const nativeChanges = [];
  const timers = new Map();
  const pressabilities = [];
  let timerId = 0;
  let timestamp = 100;
  let presses = 0;
  const eventInternals = {
    setCurrentTarget: (event, target) => { event.currentTarget = target; },
    setTarget: (event, target) => { event.target = target; },
    setBubbledPropName() {}, setCapturedPropName() {}, setEventInitTimeStamp() {},
  };
  const touchHistoryStore = evaluate(sources.touchHistory, {}).default;
  const responder = evaluate(sources.responder, {
    FabricUIManager: { getFabricUIManager: () => ({ setIsJSResponder: (node, active, block) => nativeChanges.push({ node, active, block }) }) },
    EventInternals: eventInternals,
    EventTargetInternals: { getEventTargetParent: node => node.parent },
    NodeInternals: { getCurrentProps: node => node.props, getNativeElementReference: node => node },
    ReadOnlyElement: { default: HostElement },
    ResponderEvent: { default: HostEvent },
    ResponderTouchHistoryStore: { default: touchHistoryStore },
  });
  const Pressability = evaluate(sources.pressability, {
    ReactNativeFeatureFlags: { shouldPressibilityUseW3CPointerEventsForHover: () => false },
    SoundManager: { default: { playTouchSound() {} } },
    UIManager: { default: { measure() { throw new Error('Unexpected numeric host.'); } } },
    Rect: { normalizeRect: value => value },
    Platform: { default: { OS: platform } },
    HoverState: { isHoverEnabled: () => false },
    'PressabilityPerformanceEventEmitter.js': { default: { emitEvent() {} } },
    invariant: { default: (condition, message) => { if (!condition) throw new Error(message); } },
  }, {
    process: { env: { NODE_ENV: 'test' } },
    setTimeout(callback) { const id = ++timerId; timers.set(id, callback); return id; },
    clearTimeout(id) { timers.delete(id); },
  }).default;
  const configs = Object.fromEntries(['topTouchStart', 'topTouchMove', 'topTouchEnd', 'topTouchCancel'].map(type => [
    type, { phasedRegistrationNames: { bubbled: 'onTouch', captured: 'onTouchCapture' } },
  ]));
  const dispatchNativeEvent = evaluate(sources.dispatcher, {
    ReactNativeViewConfigRegistry: { customBubblingEventTypes: configs, customDirectEventTypes: { topLayout: { registrationName: 'onLayout' } } },
    EventInternals: eventInternals,
    EventTargetInternals: { dispatchTrustedEvent(target, event) {
      assert.notEqual(target, null, 'A detached target must never enter DOM dispatch.');
      domEvents.push({ target, type: event.type });
    } },
    LegacySyntheticEvent: { default: HostEvent },
    ReactNativeEventTypeMapping: { topLevelTypeToEventType: type => type },
    ReactNativeResponder: responder,
  }).default;
  const context = {
    batchedUpdates$1: callback => callback(),
    getPublicInstance: state => state.publicInstance,
    _enableNativeEventTargetEventDispatching: null,
    reactPrivateInterface: {
      RawEventEmitter: { emit() {} },
      ReactNativeFeatureFlags: { enableNativeEventTargetEventDispatching: () => true },
      dispatchNativeEvent(target, type, payload) {
        dispatched.push({ target, type });
        dispatchNativeEvent(target, type, payload);
      },
    },
  };
  vm.runInNewContext(rendererSources.get(variant) + '; globalThis.entry = dispatchEvent;', context);
  const rootNode = new HostElement('root');
  const microphone = new HostElement('microphone', rootNode);
  const fab = new HostElement('fab', rootNode);
  function pressable(node, onPress) {
    const instance = new Pressability({ minPressDuration: 0, onPress });
    pressabilities.push(instance);
    node.props = instance.getEventHandlers();
    return instance;
  }
  const micPressability = pressable(microphone);
  pressable(fab, () => { presses++; });
  function payload(target, ended) {
    const touch = { identifier: 1, target: target?.name ?? 'detached', pageX: 10, pageY: 10, timestamp: ++timestamp };
    return { touches: ended ? [] : [touch], changedTouches: [touch], timestamp, pageX: 10, pageY: 10 };
  }
  function rawEvent(type, target, nativeEvent) {
    context.entry(target ? { stateNode: { publicInstance: target } } : null, type, nativeEvent);
  }
  function event(type, target, ended = false) {
    rawEvent(type, target, payload(target, ended));
  }
  function touch(identifier, target, pageX = 10) {
    return { identifier, target: target?.name ?? 'detached', pageX, pageY: 10, timestamp: ++timestamp };
  }
  function touchEvent(type, target, changedTouches, touches) {
    rawEvent(type, target, { changedTouches, touches, timestamp: ++timestamp, pageX: 10, pageY: 10 });
  }
  function detachMicrophone() {
    microphone.parent = null;
    micPressability.reset();
    microphone.props = {};
  }
  return {
    microphone, fab, event, rawEvent, touch, touchEvent, detachMicrophone, domEvents, dispatched, nativeChanges, dispatchNativeEvent, payload,
    touchHistory: touchHistoryStore.touchHistory,
    get presses() { return presses; },
    tapFab() { event('topTouchStart', fab); event('topTouchEnd', fab, true); },
    cleanup() {
      pressabilities.forEach(instance => instance.reset());
      assert.equal(timers.size, 0, 'Pressability timers must be cleaned up.');
    },
  };
}

function assertSelectionRecovers(h) {
  let claims = 0;
  const grantsBefore = h.nativeChanges.filter(change => change.active).length;
  h.fab.props = { onSelectionChangeShouldSetResponder() { claims++; return true; } };
  h.event('topSelectionChange', h.fab);
  assert.equal(claims, 0, 'Selection without an active touch must not negotiate.');
  for (let i = 0; i < 2; i++) {
    h.event('topTouchStart', h.fab);
    h.event('topSelectionChange', h.fab);
    h.event('topTouchEnd', h.fab, true);
  }
  assert.equal(claims, 2, 'Both later valid gestures must negotiate selection.');
  assert.equal(h.nativeChanges.filter(change => change.active).length - grantsBefore, 2);
  assert.equal(h.touchHistory.numberActiveTouches, 0);
}

// Both native touch handlers supply changedTouches and remaining touches. The
// platform changes the real Pressability handlers; raw payloads below exercise
// both a single changed pointer and a multi-pointer cancellation batch.
for (const variant of rendererSources.keys()) {
  for (const platform of ['ios', 'android']) {
    const label = variant + '/' + platform;
    for (const targetless of [false, true]) {
      test(label + ': duplicate START with one END and ' + (targetless ? 'null' : 'mounted') + ' target does not leave a phantom touch', () => {
        const h = harness(variant, platform);
        try {
          const target = targetless ? null : h.microphone;
          h.microphone.props = {};
          h.event('topTouchStart', target);
          h.event('topTouchStart', target);
          h.event('topTouchEnd', target, true);
          assert.equal(h.touchHistory.numberActiveTouches, 0);
          assertSelectionRecovers(h);
        } finally { h.cleanup(); }
      });

      test(label + ': grouped ' + (targetless ? 'null' : 'mounted') + ' touch permits selection until its final UP', () => {
        const h = harness(variant, platform);
        try {
          const target = targetless ? null : h.microphone;
          h.microphone.props = {};
          const first = h.touch(1, target);
          const second = h.touch(2, target);
          h.touchEvent('topTouchStart', target, [first, second], [first, second]);
          h.touchEvent('topTouchEnd', target, [first], [second]);
          let claims = 0;
          h.fab.props = { onSelectionChangeShouldSetResponder() { claims++; return true; } };
          h.event('topSelectionChange', h.fab);
          assert.equal(claims, 1, 'The remaining touch must still permit selection negotiation.');
          h.touchEvent('topTouchEnd', target, [second], []);
          h.event('topSelectionChange', h.fab);
          assert.equal(claims, 1, 'Selection must stop negotiating after the final UP.');
          assertSelectionRecovers(h);
        } finally { h.cleanup(); }
      });

      for (const terminal of ['topTouchEnd', 'topTouchCancel']) {
        for (const grouping of ['grouped-start', 'grouped-end']) {
          test(label + ': ' + grouping + ' with ' + (targetless ? 'null' : 'mounted') + ' target and ' + terminal + ' preserves selection', () => {
            const h = harness(variant, platform);
            try {
              const target = targetless ? null : h.microphone;
              h.microphone.props = {};
              const first = h.touch(1, target);
              const second = h.touch(2, target);
              if (grouping === 'grouped-start') {
                h.touchEvent('topTouchStart', target, [first, second], [first, second]);
                h.touchEvent(terminal, target, [first], [second]);
                assert.equal(h.touchHistory.numberActiveTouches, 1);
                h.touchEvent(terminal, target, [second], []);
              } else {
                h.touchEvent('topTouchStart', target, [first], [first]);
                h.touchEvent('topTouchStart', target, [second], [first, second]);
                h.touchEvent(terminal, target, [first, second], []);
              }
              assert.equal(h.touchHistory.touchBank[1].touchActive, false);
              assert.equal(h.touchHistory.touchBank[2].touchActive, false);
              assert.equal(h.nativeChanges.length, 0, 'Touch bookkeeping alone must not grant the responder.');
              assertSelectionRecovers(h);
            } finally { h.cleanup(); }
          });
        }

        for (const seeded of [false, true]) {
          test(label + ': ' + (seeded ? 'duplicate' : 'orphan') + ' ' + terminal + ' with ' + (targetless ? 'null' : 'mounted') + ' target does not poison selection', () => {
            const h = harness(variant, platform);
            try {
              const target = targetless ? null : h.microphone;
              h.microphone.props = {};
              if (seeded) {
                h.event('topTouchStart', target);
                h.event(terminal, target, true);
              }
              h.event(terminal, target, true);
              h.event(terminal, target, true);
              assert.equal(h.touchHistory.numberActiveTouches, 0);
              assertSelectionRecovers(h);
            } finally { h.cleanup(); }
          });
        }
      }
    }
    for (const terminal of ['topTouchEnd', 'topTouchCancel']) {
      test(label + ': detached held view releases before the first next press (' + terminal + ')', () => {
        const h = harness(variant, platform);
        try {
          h.event('topTouchStart', h.microphone);
          h.detachMicrophone();
          h.event(terminal, null, true);
          h.tapFab();
          assert.equal(h.presses, 1, 'The first FAB press after remote capture removal must work.');
          assert.equal(h.dispatched.filter(event => event.target === null && event.type === terminal).length, 1);
          assert.equal(h.domEvents.length, 3, 'Targetless touch events must skip DOM listeners.');
          assert.equal(h.nativeChanges.filter(change => change.active === false).length, 2);
          assert.equal(h.touchHistory.numberActiveTouches, 0);
          assert.equal(h.touchHistory.touchBank[1].touchActive, false);
        } finally { h.cleanup(); }
      });

      test(label + ': targetless start/' + terminal + ' preserves later selection negotiation', () => {
        const h = harness(variant, platform);
        try {
          h.event('topTouchStart', null);
          const activeAtStart = h.touchHistory.numberActiveTouches;
          const recordedAtStart = h.touchHistory.touchBank[1]?.touchActive;
          assert.equal(h.nativeChanges.length, 0, 'A null target cannot be granted the responder.');
          h.event(terminal, null, true);
          assert.equal(h.touchHistory.numberActiveTouches, 0);
          assert.equal(h.domEvents.length, 0);
          let claims = 0;
          h.fab.props = { onSelectionChangeShouldSetResponder() { claims++; return true; } };
          for (let i = 0; i < 2; i++) {
            h.event('topTouchStart', h.fab);
            h.event('topSelectionChange', h.fab);
            h.event('topTouchEnd', h.fab, true);
          }
          assert.equal(claims, 2, 'Both subsequent valid gestures must negotiate selection.');
          assert.equal(h.nativeChanges.filter(change => change.active).length, 2);
          assert.equal(activeAtStart, 1);
          assert.equal(recordedAtStart, true);
          assert.equal(h.touchHistory.numberActiveTouches, 0);
        } finally { h.cleanup(); }
      });
    }

    test(label + ': partial targetless multitouch keeps history and the remaining responder', () => {
      const h = harness(variant, platform);
      try {
        const first = h.touch(1, h.microphone);
        const second = h.touch(2, null);
        h.touchEvent('topTouchStart', h.microphone, [first], [first]);
        h.touchEvent('topTouchStart', null, [second], [first, second]);
        const moved = h.touch(2, null, 42);
        h.touchEvent('topTouchMove', null, [moved], [first, moved]);
        assert.equal(h.touchHistory.touchBank[2]?.currentPageX, 42);
        assert.equal(h.touchHistory.numberActiveTouches, 2);
        h.touchEvent('topTouchEnd', null, [moved], [first]);
        assert.equal(h.touchHistory.numberActiveTouches, 1);
        assert.equal(h.touchHistory.indexOfSingleActiveTouch, 1);
        assert.equal(h.touchHistory.touchBank[1].touchActive, true);
        assert.equal(h.touchHistory.touchBank[2].touchActive, false);
        assert.equal(h.nativeChanges.filter(change => change.active === false).length, 0,
          'The remaining pointer must keep its responder until its own end.');
        assert.equal(h.domEvents.length, 1);
        h.touchEvent('topTouchEnd', h.microphone, [first], []);
        h.tapFab();
        assert.equal(h.presses, 1);
        assert.equal(h.touchHistory.numberActiveTouches, 0);
      } finally { h.cleanup(); }
    });

    test(label + ': grouped targetless starts and ends preserve later selection negotiation', () => {
      const h = harness(variant, platform);
      try {
        const first = h.touch(1, null);
        const second = h.touch(2, null);
        h.touchEvent('topTouchStart', null, [first, second], [first, second]);
        assert.equal(h.touchHistory.numberActiveTouches, 2);
        h.touchEvent('topTouchEnd', null, [first, second], []);
        assert.equal(h.touchHistory.touchBank[1]?.touchActive, false);
        assert.equal(h.touchHistory.touchBank[2]?.touchActive, false);
        assert.equal(h.nativeChanges.length, 0);
        assert.equal(h.domEvents.length, 0);
        let claims = 0;
        h.fab.props = { onSelectionChangeShouldSetResponder() { claims++; return true; } };
        for (let i = 0; i < 2; i++) {
          h.event('topTouchStart', h.fab);
          h.event('topSelectionChange', h.fab);
          h.event('topTouchEnd', h.fab, true);
        }
        assert.equal(claims, 2);
      } finally { h.cleanup(); }
    });

    test(label + ': multi-pointer cancellation batch balances null and mounted dispatches', () => {
      const h = harness(variant, platform);
      try {
        const first = h.touch(1, h.microphone);
        const second = h.touch(2, null);
        h.touchEvent('topTouchStart', h.microphone, [first], [first]);
        h.touchEvent('topTouchStart', null, [second], [first, second]);
        // Native cancellation can carry every changed pointer for each emitter.
        h.touchEvent('topTouchCancel', null, [first, second], []);
        h.touchEvent('topTouchCancel', h.microphone, [first, second], []);
        assert.equal(h.touchHistory.numberActiveTouches, 0);
        assert.equal(h.touchHistory.touchBank[1]?.touchActive, false);
        assert.equal(h.touchHistory.touchBank[2]?.touchActive, false);
        let claims = 0;
        h.fab.props = { onSelectionChangeShouldSetResponder() { claims++; return true; } };
        for (let i = 0; i < 2; i++) {
          h.event('topTouchStart', h.fab);
          h.event('topSelectionChange', h.fab);
          h.event('topTouchEnd', h.fab, true);
        }
        assert.equal(claims, 2);
      } finally { h.cleanup(); }
    });

    test(label + ': targetless non-touch events remain ignored', () => {
      const h = harness(variant, platform);
      try {
        for (const type of ['topLayout', 'topScroll', 'topSelectionChange', 'topPointerMove']) {
          h.event(type, null);
          h.dispatchNativeEvent(null, type, h.payload(null, false));
        }
        assert.equal(h.dispatched.length, 0);
        assert.equal(h.domEvents.length, 0);
        assert.equal(h.nativeChanges.length, 0);
        assert.equal(h.touchHistory.touchBank.length, 0);
        h.tapFab();
        assert.equal(h.presses, 1);
      } finally { h.cleanup(); }
    });

    test(label + ': ordinary mounted presses keep native and DOM delivery', () => {
      const h = harness(variant, platform);
      try {
        h.tapFab();
        assert.equal(h.presses, 1);
        assert.equal(h.domEvents.length, 2);
        assert.equal(h.dispatched.length, 2);
        assert.equal(h.touchHistory.numberActiveTouches, 0);
      } finally { h.cleanup(); }
    });

    test(label + ': targetless responder callback errors rethrow after tracking without DOM dispatch', () => {
      for (const type of ['topTouchMove', 'topTouchEnd', 'topTouchCancel']) {
        const h = harness(variant, platform);
        try {
          h.event('topTouchStart', h.microphone);
          const failure = new Error('responder callback failed: ' + type);
          const handler = { topTouchMove: 'onResponderMove', topTouchEnd: 'onResponderRelease', topTouchCancel: 'onResponderTerminate' }[type];
          h.microphone.props[handler] = () => { throw failure; };
          assert.throws(() => h.event(type, null, type !== 'topTouchMove'), error => error === failure);
          assert.equal(h.domEvents.length, 1);
          if (type === 'topTouchMove') h.event('topTouchEnd', null, true);
          assert.equal(h.touchHistory.numberActiveTouches, 0);
          h.tapFab();
          assert.equal(h.presses, 1, 'The caught lifecycle error must not poison the next responder.');
        } finally { h.cleanup(); }
      }
    });
  }
}

test('negative control: dropping the detached terminal event consumes the first press', () => {
  const h = harness();
  try {
    h.event('topTouchStart', h.microphone);
    h.detachMicrophone();
    // The transport fault is the explicit premise, not a rewritten responder.
    h.tapFab();
    assert.equal(h.presses, 0);
    h.tapFab();
    assert.equal(h.presses, 1);
  } finally { h.cleanup(); }
});
