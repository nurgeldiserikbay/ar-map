# WebAssembly build of the portable core (core/), owned by the web adapter.
# Does not change core/CMakeLists.txt: the core is pulled in as a subdirectory.
# Build: scripts/build-wasm.sh (needs an activated emsdk, see README.md).
cmake_minimum_required(VERSION 3.20)
project(ar_map_core_wasm LANGUAGES C CXX)
if(NOT EMSCRIPTEN)
  message(FATAL_ERROR "bindings/web must be configured with emcmake (Emscripten)")
endif()
set(BUILD_TESTING OFF CACHE BOOL "" FORCE)
add_subdirectory(${CMAKE_CURRENT_SOURCE_DIR}/../../core core)
target_compile_options(ar_map_core PRIVATE -fno-exceptions -fno-rtti)

add_executable(ar_map_core_wasm src/entry.c)
target_link_libraries(ar_map_core_wasm PRIVATE ar_map_core)
set_target_properties(ar_map_core_wasm PROPERTIES OUTPUT_NAME ar_map_core SUFFIX ".mjs")
# C ABI v1 (core/include/ar_map/*.h). 32 MiB fixed memory, no growth: a BA window
# (≈ 150 B of work memory per observation) plus a vision workspace (src/index.ts
# createVisionWorkspace: 3 image pyramids + affine templates ≈ 9 MiB at 640×480).
# Keep in sync with src/index.ts EXPORTS.
set(AR_EXPORTS
  _ar_abi_version _ar_apply _ar_compose _ar_inverse _ar_convert_point _ar_convert_pose
  _ar_lla_to_ecef _ar_ecef_to_enu
  _ar_cov_validate _ar_cov_transform _ar_cov_compose_independent _ar_cov_point _ar_cov_mahalanobis6
  _ar_ba_solve _ar_ba_solve_planes
  _ar_klt_track _ar_tpl_record_size _ar_tpl_init _ar_tpl_align _ar_corners_detect _ar_pnp_refine
  _malloc _free)
list(JOIN AR_EXPORTS "," AR_EXPORTS_CSV)
target_link_options(ar_map_core_wasm PRIVATE
  --no-entry
  -O3
  -sSTRICT=1
  -sMODULARIZE=1
  -sEXPORT_ES6=1
  -sEXPORT_NAME=createArMapCoreModule
  -sENVIRONMENT=web,worker,node
  -sFILESYSTEM=0
  -sALLOW_MEMORY_GROWTH=0
  -sSTACK_SIZE=65536
  -sINITIAL_MEMORY=33554432
  -sINCOMING_MODULE_JS_API=wasmBinary,locateFile
  -sEXPORTED_RUNTIME_METHODS=HEAPF64,HEAPF32,HEAPU8,HEAP32
  "-sEXPORTED_FUNCTIONS=${AR_EXPORTS_CSV}")
