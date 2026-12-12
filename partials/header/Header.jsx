import { nightTokyo } from "@/utils/fonts"
import styles from "./header.module.css"
import Link from "next/link"
import Links from "./Links"
import Search from "./Search"
import Responsive from "./Responsive"


const Header = () => {
  return (
    <div className={styles.container}>
      <div className={styles.wrapper}>

        <div className={styles.left}>

          <Responsive />

          <Link href={"/"} className={`${nightTokyo.className} text-white flex items-center gap-2`}>
            {/* Red M logo (SVG wrapper so it stays crisp at any size) */}
            <img
              src="/images/logo.svg"
              alt="Movie Verse"
              width={50}
              height={50}
              className="rounded-lg" />
            <span className="text-3xl">SK MOVIES</span>
          </Link>

          {/* links */}
          <Links />

        </div>

        <div className={`${styles.right} min-[1390px]:w-[24%]`}>
          <Search />
          {/* notification */}
          {/* <div className="text-2xl text-slate-200">
            <Bell />
          </div> */}


        </div>

      </div>
    </div>
  )
}

export default Header