// Optional WJM graphics plug-in for a local, isolated development build.
// This is an in-process application plug-in, loaded once before the game
// creates its device. Resolve only the exact companion of this executable.
#include <windows.h>
#include <node_api.h>
#include <string>
NAPI_MODULE_INIT() {
    wchar_t path[32768]{};
    const DWORD count=GetModuleFileNameW(nullptr,path,DWORD(std::size(path)));
    if(!count||count>=std::size(path)){
        napi_throw_error(env,nullptr,"No executable directory");return nullptr;
    }
    std::wstring file(path,count);
    file.resize(file.find_last_of(L"\\/")+1);
    file+=L"rtx-encore.asi";
    auto plugin=LoadLibraryExW(file.c_str(),nullptr,
        LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR|LOAD_LIBRARY_SEARCH_SYSTEM32);
    if(!plugin){
        auto message=std::string("RTX Encore load error ")+std::to_string(GetLastError());
        napi_throw_error(env,nullptr,message.c_str());return nullptr;
    }
    // The ASI interface supports an optional initialization callback.
    using Init=void (__cdecl*)();
    if(auto init=reinterpret_cast<Init>(GetProcAddress(plugin,"InitializeASI")))init();
    return exports;
}
