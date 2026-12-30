#pragma once
#include <windowsx.h>
#include <Xinput.h>
#include <psapi.h>
#pragma comment(lib,"psapi.lib")
#include <condition_variable>
#include <shellapi.h>
#include <wrl.h>
#include "device.hpp"
#include "gpu.hpp"
#pragma comment(lib,"xinput.lib")

namespace direct {
struct Window {
    struct Input { int type=0,a=0,b=0,c=0,d=0,mod=0; };
    HWND hwnd=nullptr;
    HANDLE ready=nullptr;
    std::thread events;
    std::mutex lock;
    std::deque<Input> activity;
    std::atomic_bool quit=false,hasImage=false,focused=false;
    bool showcase=false;
    std::atomic_int w=0,h=0,load=0;
    bool hidden=false,fullscreen=false,grab=false,clip=false,mouseDown=false,onDisplay=false,dragSizing=false;
    unsigned keyMask=0;
    std::wstring stage=L"正在启动图形引擎";
    std::wstring fail;
    RECT restore{};
    DWORD style=WS_OVERLAPPEDWINDOW;
    enum { CHANGE_GRAB=WM_APP+1,CHANGE_FULLSCREEN,FINISH,STAGE,SHOW_TEST };
    void showTest(){
        if(!showcase||hidden||!hwnd||IsIconic(hwnd))return;
        SetWindowPos(hwnd,HWND_TOPMOST,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOOWNERZORDER|SWP_SHOWWINDOW);
        SetForegroundWindow(hwnd);
    }
    int mods(){
        return ((GetKeyState(VK_SHIFT)&0x8000)?1:0)|((GetKeyState(VK_CONTROL)&0x8000)?2:0)|
            ((GetKeyState(VK_MENU)&0x8000)?4:0);
    }
    void add(int type,int a=0,int b=0,int c=0,int d=0){
        std::lock_guard guard(lock);
        if(!activity.empty()&&type==activity.back().type){
            auto& old=activity.back();
            if(type==3){old.a+=a;old.b+=b;return;}
            if(type==4||type==8){old={type,a,b,c,d,mods()};return;}
        }
        if(activity.size()>4096)activity.pop_front();
        activity.push_back({type,a,b,c,d,mods()});
    }
    void mouse(bool want){
        want=want&&focused&&!hidden&&GetForegroundWindow()==hwnd&&!IsIconic(hwnd);
        if(clip==want)return;
        if(want){
            RECT rect{};GetClientRect(hwnd,&rect);
            MapWindowPoints(hwnd,nullptr,(POINT*)&rect,2);
            if(rect.bottom<=rect.top||rect.right<=rect.left)return;
            ClipCursor(&rect);SetCursor(nullptr);clip=true;
        }else{
            ClipCursor(nullptr);SetCursor(LoadCursorW(nullptr,IDC_ARROW));clip=false;
        }
    }
    void borderless(bool full){
        if(full==fullscreen||hidden)return;
        fullscreen=full;
        if(full){
            GetWindowRect(hwnd,&restore);style=DWORD(GetWindowLongPtrW(hwnd,GWL_STYLE));
            MONITORINFO monitor{sizeof(monitor)};
            GetMonitorInfoW(MonitorFromWindow(hwnd,MONITOR_DEFAULTTONEAREST),&monitor);
            auto& r=monitor.rcMonitor;
            SetWindowLongPtrW(hwnd,GWL_STYLE,WS_POPUP|WS_VISIBLE);
            SetWindowPos(hwnd,HWND_TOP,r.left,r.top,r.right-r.left,r.bottom-r.top,SWP_FRAMECHANGED|SWP_NOOWNERZORDER);
        }else{
            SetWindowLongPtrW(hwnd,GWL_STYLE,style);
            SetWindowPos(hwnd,nullptr,restore.left,restore.top,restore.right-restore.left,restore.bottom-restore.top,SWP_FRAMECHANGED|SWP_NOZORDER|SWP_NOOWNERZORDER);
        }
        add(11,fullscreen);
    }
    void paint(HDC dc){
        if(hasImage&&fail.empty())return;
        RECT r;GetClientRect(hwnd,&r);
        const int W=r.right,H=r.bottom;
        HDC back=CreateCompatibleDC(dc);HBITMAP bmp=CreateCompatibleBitmap(dc,W,H);
        auto prev=SelectObject(back,bmp);
        auto fill=[&](RECT rect,COLORREF c){
            auto br=CreateSolidBrush(c);FillRect(back,&rect,br);DeleteObject(br);
        };
        fill(r,RGB(3,9,17));
        SetBkMode(back,TRANSPARENT);
        const int centre=W/2,mid=H/2;float unit=std::clamp(H/900.f,.7f,2.5f);
        auto print=[&](int y,int size,const wchar_t* text,COLORREF c,bool brand=false){
            auto font=CreateFontW(-int(size*unit),0,0,0,brand?550:400,0,0,0,DEFAULT_CHARSET,OUT_DEFAULT_PRECIS,
                CLIP_DEFAULT_PRECIS,CLEARTYPE_QUALITY,DEFAULT_PITCH,brand?L"Bahnschrift":L"Microsoft YaHei UI");
            auto old=SelectObject(back,font);SetTextColor(back,c);SetTextAlign(back,TA_CENTER|TA_TOP);
            TextOutW(back,centre,mid+int(y*unit),text,int(wcslen(text)));
            SelectObject(back,old);DeleteObject(font);
        };
        print(-100,65,L"WJM-SPACE",RGB(223,244,248),true);
        const int bar=int(370*unit);
        fill({centre-bar/2,mid,centre+bar/2,mid+2},RGB(28,49,62));
        fill({centre-bar/2,mid,centre-bar/2+bar*std::clamp(load.load(),1,100)/100,mid+2},RGB(88,226,220));
        std::wstring caption;
        {std::lock_guard guard(lock);caption=stage;}
        print(24,16,caption.c_str(),RGB(166,195,204));
        print(74,13,L"D I R E C T 3 D   1 2      /      T I A N Q U E   P O R T",RGB(108,139,154),true);
        BitBlt(dc,0,0,W,H,back,0,0,SRCCOPY);
        SelectObject(back,prev);DeleteObject(bmp);DeleteDC(back);
    }
    void updateGrab(){mouse(false);if(grab)mouse(true);}
    void clientSize(){
        RECT r{};GetClientRect(hwnd,&r);
        if(r.right>0&&r.bottom>0){
            w=r.right;h=r.bottom;
            if(!dragSizing)add(8,w,h);
        }
        updateGrab();
    }
    LRESULT on(UINT message,WPARAM wp,LPARAM lp){
        switch(message){
        case WM_GETMINMAXINFO:{
            auto* mm=reinterpret_cast<MINMAXINFO*>(lp);
            mm->ptMinTrackSize={820,540};return 0;
        }
        case WM_SIZE:
            if(wp==SIZE_MINIMIZED){mouse(false);add(10,1);}
            else {clientSize();add(10,0);}
            return 0;
        case WM_ENTERSIZEMOVE:dragSizing=true;mouse(false);return 0;
        case WM_EXITSIZEMOVE:dragSizing=false;clientSize();return 0;
        case WM_MOVE:if(!dragSizing)updateGrab();return 0;
        case WM_DPICHANGED:{
            if(!fullscreen){auto* r=(RECT*)lp;SetWindowPos(hwnd,nullptr,r->left,r->top,r->right-r->left,r->bottom-r->top,SWP_NOZORDER|SWP_NOACTIVATE);}
            return 0;
        }
        case WM_ERASEBKGND:return 1;
        case WM_PAINT:{PAINTSTRUCT ps;HDC dc=BeginPaint(hwnd,&ps);paint(dc);EndPaint(hwnd,&ps);return 0;}
        case WM_ACTIVATEAPP:
            focused=wp!=0;
            if(!wp){mouse(false);grab=false;mouseDown=false;ReleaseCapture();}
            else updateGrab();
            add(9,focused);return 0;
        case WM_SETCURSOR:if(clip&&LOWORD(lp)==HTCLIENT){SetCursor(nullptr);return TRUE;}break;
        case WM_KEYDOWN:case WM_SYSKEYDOWN:case WM_KEYUP:case WM_SYSKEYUP:{
            bool pressed=message==WM_KEYDOWN||message==WM_SYSKEYDOWN;
            if(wp==VK_F4&&(GetKeyState(VK_MENU)&0x8000))break;
            if(wp==VK_RETURN&&(lp&(1u<<29))){if(pressed&&!(lp&(1u<<30)))borderless(!fullscreen);return 0;}
            UINT code=UINT(wp);bool extended=bool(lp&(1u<<24));
            if(code==VK_SHIFT)code=MapVirtualKeyW((lp>>16)&255,MAPVK_VSC_TO_VK_EX);
            if(code==VK_CONTROL)code=extended?VK_RCONTROL:VK_LCONTROL;
            if(code==VK_MENU)code=extended?VK_RMENU:VK_LMENU;
            add(pressed?1:2,code,int((lp>>16)&255),int((lp>>30)&1),extended);
            return 0;
        }
        case WM_CHAR:if(wp>=32&&wp!=127)add(12,int(wp));return 0;
        case WM_INPUT:{
            if(!grab||!clip||!focused)break;
            RAWINPUT raw{};UINT bytes=sizeof(raw);
            if(GetRawInputData((HRAWINPUT)lp,RID_INPUT,&raw,&bytes,sizeof(RAWINPUTHEADER))==bytes&&raw.header.dwType==RIM_TYPEMOUSE){
                auto& m=raw.data.mouse;
                if(!(m.usFlags&MOUSE_MOVE_ABSOLUTE)&&(m.lLastX||m.lLastY))add(3,m.lLastX,m.lLastY);
            }
            break;
        }
        case WM_MOUSEMOVE:if(!clip)add(4,GET_X_LPARAM(lp),GET_Y_LPARAM(lp));return 0;
        case WM_LBUTTONDOWN:case WM_LBUTTONUP:case WM_RBUTTONDOWN:case WM_RBUTTONUP:case WM_MBUTTONDOWN:case WM_MBUTTONUP:
        case WM_XBUTTONDOWN:case WM_XBUTTONUP:{
            const bool pressed=message==WM_LBUTTONDOWN||message==WM_RBUTTONDOWN||message==WM_MBUTTONDOWN||message==WM_XBUTTONDOWN;
            const int button=message==WM_LBUTTONDOWN||message==WM_LBUTTONUP?0:message==WM_RBUTTONDOWN||message==WM_RBUTTONUP?2:
                message==WM_MBUTTONDOWN||message==WM_MBUTTONUP?1:GET_XBUTTON_WPARAM(wp)==XBUTTON1?3:4;
            if(pressed){SetCapture(hwnd);mouseDown=true;}
            else if(!(wp&(MK_LBUTTON|MK_RBUTTON|MK_MBUTTON|MK_XBUTTON1|MK_XBUTTON2))){ReleaseCapture();mouseDown=false;}
            add(pressed?5:6,button,GET_X_LPARAM(lp),GET_Y_LPARAM(lp));
            return TRUE;
        }
        case WM_MOUSEWHEEL:{
            POINT p{GET_X_LPARAM(lp),GET_Y_LPARAM(lp)};ScreenToClient(hwnd,&p);
            add(7,-GET_WHEEL_DELTA_WPARAM(wp),p.x,p.y);return 0;
        }
        case CHANGE_GRAB:grab=wp!=0;mouse(grab);return 0;
        case CHANGE_FULLSCREEN:borderless(wp!=0);return 0;
        case STAGE:if(!hasImage)InvalidateRect(hwnd,nullptr,FALSE);return 0;
        case SHOW_TEST:showTest();return 0;
        case WM_CLOSE:quit=true;mouse(false);ShowWindow(hwnd,SW_HIDE);SetTimer(hwnd,3,9000,nullptr);return 0;
        case WM_TIMER:if(wp==3&&quit)ExitProcess(0);return 0;
        case FINISH:mouse(false);DestroyWindow(hwnd);return 0;
        case WM_DESTROY:quit=true;mouse(false);PostQuitMessage(0);return 0;
        }
        return DefWindowProcW(hwnd,message,wp,lp);
    }
    static LRESULT CALLBACK proc(HWND h,UINT m,WPARAM w,LPARAM l){
        auto* self=(Window*)GetWindowLongPtrW(h,GWLP_USERDATA);
        if(m==WM_NCCREATE){
            self=(Window*)((CREATESTRUCTW*)l)->lpCreateParams;self->hwnd=h;
            SetWindowLongPtrW(h,GWLP_USERDATA,(LONG_PTR)self);
        }
        return self?self->on(m,w,l):DefWindowProcW(h,m,w,l);
    }
    void launch(int width,int height,bool hide){
        if(hwnd)return;
        hidden=hide;
        ready=CreateEvent(nullptr,TRUE,FALSE,nullptr);
        events=std::thread([this,width,height](){
            SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED);
            HINSTANCE app=GetModuleHandleW(nullptr);
            WNDCLASSEXW cls{sizeof(cls)};cls.hInstance=app;cls.lpfnWndProc=proc;cls.lpszClassName=L"WjmSpaceClient";
            cls.hCursor=LoadCursorW(nullptr,IDC_ARROW);cls.hIcon=LoadIconW(app,MAKEINTRESOURCEW(1));
            RegisterClassExW(&cls);
            RECT work{};SystemParametersInfoW(SPI_GETWORKAREA,0,&work,0);
            const int mw=work.right-work.left,mh=work.bottom-work.top;
            RECT r{0,0,width>0?width:std::min(1920,int(.88*mw)),height>0?height:std::min(1080,int(.85*mh))};
            // A hidden verification swap chain may be larger than the monitor.
            // An overlapped window is constrained by the desktop tracking size.
            const DWORD windowStyle=hidden?WS_POPUP:style;
            AdjustWindowRectExForDpi(&r,windowStyle,FALSE,0,GetDpiForSystem());
            int sx=r.right-r.left,sy=r.bottom-r.top;
            auto hWnd=CreateWindowExW(0,cls.lpszClassName,L"wjm-space  ·  Direct3D 12",windowStyle,work.left+(mw-sx)/2,work.top+(mh-sy)/2,
                sx,sy,nullptr,nullptr,app,this);
            if(!hWnd){SetEvent(ready);return;}
            clientSize();
            if(!hidden){
                RAWINPUTDEVICE mouseDevice{1,2,0,hwnd};RegisterRawInputDevices(&mouseDevice,1,sizeof(mouseDevice));
                ShowWindow(hwnd,SW_SHOWNORMAL);UpdateWindow(hwnd);
                if(showcase)showTest();
                else SetForegroundWindow(hwnd);
            }
            SetEvent(ready);
            MSG msg{};
            while(GetMessageW(&msg,nullptr,0,0)>0){TranslateMessage(&msg);DispatchMessageW(&msg);}
            CoUninitialize();
        });
        if(WaitForSingleObject(ready,10000)!=WAIT_OBJECT_0||!hwnd)throw std::runtime_error("Cannot create Win32 game window");
        CloseHandle(ready);ready=nullptr;
    }
    // Only the script/render thread needs deadline preference while terrain
    // workers are busy. Leave the process, input thread and workers alone.
    bool flightPriority=false;
    void flight(bool enabled){
        HANDLE thread=GetCurrentThread();
        int previous=GetThreadPriority(thread);
        if(enabled && !flightPriority && previous==THREAD_PRIORITY_NORMAL)
            flightPriority=SetThreadPriority(thread,THREAD_PRIORITY_ABOVE_NORMAL)!=0;
        if(!enabled && flightPriority){
            if(previous==THREAD_PRIORITY_ABOVE_NORMAL)SetThreadPriority(thread,THREAD_PRIORITY_NORMAL);
            flightPriority=false;
        }
    }
    void close(){
        flight(false);
        quit=true;if(hwnd)PostMessage(hwnd,FINISH,0,0);
        if(events.joinable())events.join();
        hwnd=nullptr;
    }
    void progress(int n,const std::string& message){
        {std::lock_guard guard(lock);load=n;stage=wjm::wide(message);}
        if(hwnd&&!hasImage)PostMessage(hwnd,STAGE,0,0);
    }
    Object take(Env env){
        auto result=Object::New(env);
        result.Set("width",w.load());result.Set("height",h.load());
        result.Set("focused",focused.load());result.Set("quit",quit.load());
        std::deque<Input> items;
        {std::lock_guard guard(lock);items.swap(activity);}
        auto list=Array::New(env,items.size()*6);uint32_t i=0;
        for(auto& item:items)for(int value:{item.type,item.a,item.b,item.c,item.d,item.mod})list.Set(i++,Number::New(env,value));
        result.Set("events",list);
        return result;
    }
    Value pad(Env env){
        XINPUT_STATE input{};
        if(XInputGetState(0,&input)!=ERROR_SUCCESS)return env.Null();
        const auto& g=input.Gamepad;
        const int vals[]={int(g.wButtons),int(g.bLeftTrigger),int(g.bRightTrigger),int(g.sThumbLX),int(g.sThumbLY),int(g.sThumbRX),int(g.sThumbRY)};
        auto a=Array::New(env,7);
        for(unsigned i=0;i<7;i++)a.Set(i,Number::New(env,vals[i]));
        return a;
    }
};
inline Window& window(){static Window* win=new Window;return *win;}
inline Value desktop(const CallbackInfo& a){
    return safe(a,[&]()->Value{
        auto& owner=window();auto env=a.Env();
        switch(uint(a[0])){
        case 0:owner.showcase=boolean(a[4]);owner.launch(uint(a[1]),uint(a[2]),boolean(a[3]));return owner.take(env);
        case 1:return owner.take(env);
        case 2:PostMessage(owner.hwnd,Window::CHANGE_GRAB,boolean(a[1]),0);break;
        case 3:PostMessage(owner.hwnd,Window::CHANGE_FULLSCREEN,boolean(a[1]),0);break;
        case 4:owner.progress(uint(a[1]),utf(a[2]));break;
        case 5:owner.close();break;
        case 6:return owner.pad(env);
        case 7:if(!owner.hidden)MessageBoxW(owner.hwnd,wjm::wide(utf(a[1])).c_str(),L"wjm-space",MB_ICONERROR|MB_OK);break;
        case 8:owner.quit=true;break;
        case 9:PostMessage(owner.hwnd,Window::SHOW_TEST,0,0);break;
        case 11:owner.flight(boolean(a[1]));break;
        case 12:{
            // Per-process private commit can be substantially higher than
            // the working set. Query on demand, outside the presentation loop.
            auto out=Object::New(env);
            constexpr double mib=1024.*1024.;
            PROCESS_MEMORY_COUNTERS_EX process{};
            if(GetProcessMemoryInfo(GetCurrentProcess(),reinterpret_cast<PROCESS_MEMORY_COUNTERS*>(&process),sizeof(process))){
                out.Set("privateMiB",process.PrivateUsage/mib);
                out.Set("residentMiB",process.WorkingSetSize/mib);
            }
            MEMORYSTATUSEX status{};
            status.dwLength=sizeof(status);
            if(GlobalMemoryStatusEx(&status)){
                out.Set("commitFreeMiB",status.ullAvailPageFile/mib);
                out.Set("ramFreeMiB",status.ullAvailPhys/mib);
            }
            return out;
        }
        case 10:return Napi::Boolean::New(env,owner.hwnd&&IsWindowVisible(owner.hwnd)&&!IsIconic(owner.hwnd)&&GetForegroundWindow()==owner.hwnd);
        }
        return env.Undefined();
    });
}
}
