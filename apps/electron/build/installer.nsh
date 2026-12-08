; GLPOLY工作台 - NSIS 安装器定制
;
; 在安装开始前（customInit）执行环境检测：
;   1) 系统/硬件硬性检查 —— 不满足直接中止并说明原因
;   2) 可选依赖（Git / Node.js）—— 缺失时逐个用安装器原生弹窗询问，
;      用户同意后静默下载安装
;
; 与 PowerShell 的协议（全部用退出码，不做字符串解析，最可靠）：
;   主检测  -OutFile <path>  : 0=通过, 10=硬性不满足（FATAL= 行给出原因）
;   单项检测 -CheckGit       : 0=已安装, 1=未安装
;   单项检测 -CheckNode      : 0=已安装, 1=未安装
;   安装依赖 -InstallGit / -InstallNode : 0=流程结束
;
; 为什么询问放在 NSIS：MessageBox 由安装器进程弹出一定可见；
; 从 nsExec 启动的 PowerShell 里弹 MessageBox 在部分环境会立即返回。

!include "LogicLib.nsh"

!define GLPOLY_ENV_PS1 "$PLUGINSDIR\installer-env-check.ps1"
!define GLPOLY_PS_CMD 'powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File'

!macro customInit
  !ifndef BUILD_UNINSTALLER
    Call GlpolyEnvironmentCheck
  !endif
!macroend

; 运行 PowerShell 检测脚本；参数 1 = 附加参数串
; 结果：$R0 = 退出码（"error" 表示启动失败）
Function GlpolyRunPs
  nsExec::ExecToStack '${GLPOLY_PS_CMD} "${GLPOLY_ENV_PS1}" $R1'
  Pop $R0
  Pop $R2
FunctionEnd

; 从结果文件读 FATAL= 行内容到 $R3
Function GlpolyReadFatal
  StrCpy $R3 "(未能读取具体原因)"
  ClearErrors
  FileOpen $R4 "$PLUGINSDIR\glpoly-env-result.txt" r
  ${If} ${Errors}
    Return
  ${EndIf}
  ${Do}
    FileRead $R4 $R5
    ${If} $R5 == ""
      ${Break}
    ${EndIf}
    ; 行以 FATAL= 开头则截取后段
    StrCpy $R6 $R5 6
    ${If} $R6 == "FATAL="
      StrCpy $R3 $R5 "" 6
      ; 去掉行尾 CR/LF
      ${Do}
        StrCpy $R7 $R3 1 -1
        ${If} $R7 == "$\r"
          StrCpy $R3 $R3 -1
        ${ElseIf} $R7 == "$\n"
          StrCpy $R3 $R3 -1
        ${Else}
          ${Break}
        ${EndIf}
      ${Loop}
      ${Break}
    ${EndIf}
  ${Loop}
  FileClose $R4
FunctionEnd

Function GlpolyEnvironmentCheck
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "${BUILD_RESOURCES_DIR}\installer-env-check.ps1"

  DetailPrint "正在检查系统环境..."

  ; ---- 1. 硬性检查 ----
  StrCpy $R1 '-OutFile "$PLUGINSDIR\glpoly-env-result.txt"'
  Call GlpolyRunPs

  ${If} $R0 == "error"
    DetailPrint "环境检测未能启动，跳过检查继续安装。"
    Goto glpoly_check_deps
  ${EndIf}

  ${If} $R0 == "10"
    Call GlpolyReadFatal
    MessageBox MB_ICONSTOP|MB_OK \
      '"GLPOLY工作台" 无法在这台电脑上安装：$\r$\n$\r$\n$R3$\r$\n$\r$\n请联系 IT 获取支持的 Windows 版本或清理磁盘空间。' \
      /SD IDOK IDOK +1
    Abort "系统环境不满足要求"
  ${EndIf}

  DetailPrint "系统与硬件检查通过。"

  glpoly_check_deps:

  ; ---- 2. Git ----
  StrCpy $R1 '-CheckGit'
  Call GlpolyRunPs
  ${If} $R0 == "1"
    MessageBox MB_YESNO|MB_ICONQUESTION \
      '检测到未安装 Git。$\r$\n$\r$\nGit 用于 Agent 查看代码改动、生成提交；未安装时「改动」面板与 git 相关操作不可用。$\r$\n$\r$\n现在自动下载并安装 Git 吗？（约 66 MB，选择「否」可稍后自行安装）' \
      /SD IDNO IDYES glpoly_git_yes IDNO glpoly_git_no
    glpoly_git_yes:
      DetailPrint "正在安装 Git（可能需要几分钟）..."
      StrCpy $R1 '-InstallGit'
      Call GlpolyRunPs
      DetailPrint "Git 安装流程结束。"
      Goto glpoly_check_node
    glpoly_git_no:
      DetailPrint "已跳过 Git 安装。"
  ${EndIf}

  glpoly_check_node:

  ; ---- 3. Node.js ----
  StrCpy $R1 '-CheckNode'
  Call GlpolyRunPs
  ${If} $R0 == "1"
    MessageBox MB_YESNO|MB_ICONQUESTION \
      '检测到未安装 Node.js。$\r$\n$\r$\nNode.js 用于运行 npx 型 MCP 服务器（如部分搜索、数据库工具）；未安装时工作台主体与内置能力不受影响。$\r$\n$\r$\n现在自动下载并安装 Node.js 吗？（约 28 MB，选择「否」可稍后自行安装）' \
      /SD IDNO IDYES glpoly_node_yes IDNO glpoly_node_no
    glpoly_node_yes:
      DetailPrint "正在安装 Node.js（可能需要几分钟）..."
      StrCpy $R1 '-InstallNode'
      Call GlpolyRunPs
      DetailPrint "Node.js 安装流程结束。"
      Goto glpoly_env_done
    glpoly_node_no:
      DetailPrint "已跳过 Node.js 安装。"
  ${EndIf}

  glpoly_env_done:
  DetailPrint "环境检查完成，开始安装工作台。"
FunctionEnd
