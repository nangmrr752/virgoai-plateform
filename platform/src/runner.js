import {
  newQuickJSWASMModuleFromVariant,
  newVariant,
  RELEASE_SYNC,
} from "quickjs-emscripten";
import wasmLocation from "@jitl/quickjs-wasmfile-release-sync/wasm?url";

self.onmessage = async ({ data }) => {
  try {
    const engine = await newQuickJSWASMModuleFromVariant(
      newVariant(RELEASE_SYNC, { wasmLocation }),
    );
    const vm = engine.newContext();
    try {
      vm.runtime.setMemoryLimit(16 * 1024 * 1024);
      vm.runtime.setMaxStackSize(256 * 1024);
      const until = Date.now() + 1500;
      vm.runtime.setInterruptHandler(() => Date.now() > until);
      const code = `(()=>{
 let log="",count=0;
 const console={log(...args){if(log.length<16000)log+=args.map(String).join(" ")+"\\n"}};
 const test=(name,ok)=>{if(!ok)throw Error("Failed: "+name);count++;console.log("Passed:",name)};
 ${data.source}
 ${data.tests}
 return log.slice(0,16000)+"Tests passed: "+count;
 })()`;
      const result = vm.evalCode(code);
      const handle = result.error || result.value;
      try {
        self.postMessage({
          error: !!result.error,
          text: vm.getString(handle).slice(0, 17000),
        });
      } finally {
        handle.dispose();
      }
    } finally {
      vm.dispose();
    }
  } catch (e) {
    self.postMessage({ error: true, text: e.message });
  }
};
