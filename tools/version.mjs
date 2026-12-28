// Windows Installer compares three numeric fields. Reserve the last slot
// of each patch for the stable release, after beta.1 through beta.98.
export function windowsVersion(version) {
  const m=/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-beta\.([1-9]\d?))?$/.exec(version)
  if(!m || +m[1]>255 || +m[2]>255 || +m[3]>654 || +m[4]>98)
    throw Error('无法映射到 Windows 安装包版本：'+version)
  const stage=m[4]??'99'
  return {
    msi:[m[1],m[2],Number(m[3])*100+Number(stage)].join('.'),
    assembly:[m[1],m[2],m[3],stage].join('.')
  }
}
