-- "Open window" for Terminal: shows the tab whose tty is in DASH_TTY. Answers "found" or "none". Changes nothing else.
set want to "/dev/" & (system attribute "DASH_TTY")
tell application "Terminal"
	repeat with w in windows
		try
			repeat with t in tabs of w
				if tty of t is want then
					if miniaturized of w then set miniaturized of w to false
					set selected of t to true
					set index of w to 1
					activate
					return "found"
				end if
			end repeat
		end try
	end repeat
end tell
return "none"
